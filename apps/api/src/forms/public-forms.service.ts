import { BadRequestException, ForbiddenException, GoneException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { validateFormSubmission } from './form-schema';
import { CreatePublicLinkDto } from './dto/public-form.dto';
import {
  LinkRow, hashClientIp, hashPublicToken, isValidPublicToken, linkState, publicIpLimitPerHour, publicSchemaView,
} from './public-form-rules';

const MAX_ACTIVE_LINKS_PER_VERSION = 20;

type LinkLookup = LinkRow & {
  id: string; tenantId: string; formVersionId: string; title: string | null; formName: string | null;
  schema: Record<string, unknown>;
};

/**
 * Public (anonymous) form links.
 * Administration is tenant-scoped and permission-guarded in the controller; the public endpoints are reachable by anyone
 * who holds a link token, so everything they accept is re-validated here against the published schema.
 */
@Injectable()
export class PublicFormsService {
  constructor(private readonly dataSource: DataSource) {}

  // ---------------------------------------------------------------- administration

  async createLink(versionId: string, dto: CreatePublicLinkDto, tenantId: string | null | undefined, userId: string) {
    if (!tenantId) throw new ForbiddenException('An active tenant context is required');
    const opensAt = dto.opensAt ? new Date(dto.opensAt) : null;
    const closesAt = dto.closesAt ? new Date(dto.closesAt) : null;
    if ((opensAt && Number.isNaN(opensAt.getTime())) || (closesAt && Number.isNaN(closesAt.getTime()))) throw new BadRequestException('Dates are invalid');
    if (closesAt && closesAt.getTime() <= (opensAt ?? new Date()).getTime()) throw new BadRequestException('The closing time must be later than the opening time and in the future');

    return this.dataSource.transaction(async manager => {
      const [version] = await manager.query(
        `SELECT fv.id, upper(COALESCE(to_jsonb(fv)->>'status', '')) AS status
           FROM form_versions fv
           JOIN form_definitions fd ON fd.id = fv."definitionId" AND fd."tenantId" = fv."tenantId"
           JOIN organizations o ON o.id = fd."organizationId" AND o."isActive" = true
           JOIN tenants t ON t.id = fv."tenantId" AND t.status = 'ACTIVE'
          WHERE fv.id = $1 AND fv."tenantId" = $2
          FOR UPDATE OF fv`,
        [versionId, tenantId],
      );
      if (!version) throw new NotFoundException('Form version not found');
      if (version.status !== 'PUBLISHED') throw new BadRequestException('Only a published form version can be shared publicly');
      const [{ active }] = await manager.query(
        `SELECT count(*)::int AS active FROM form_public_links WHERE "formVersionId" = $1 AND "revokedAt" IS NULL AND "isActive" = true`,
        [versionId],
      );
      if (active >= MAX_ACTIVE_LINKS_PER_VERSION) throw new BadRequestException(`A form version can have at most ${MAX_ACTIVE_LINKS_PER_VERSION} active public links`);

      const token = randomBytes(32).toString('base64url');
      const [created] = await manager.query(
        `INSERT INTO form_public_links ("tenantId","formVersionId","tokenHash",title,"opensAt","closesAt","maxSubmissions","createdByUserId")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, "createdAt"`,
        [tenantId, versionId, hashPublicToken(token), dto.title?.trim() || null, opensAt, closesAt, dto.maxSubmissions ?? null, userId],
      );
      // The token is shown exactly once: only its hash is stored.
      return { id: created.id, token, path: `/f/${token}`, createdAt: created.createdAt };
    });
  }

  async listLinks(versionId: string, tenantId: string | null | undefined) {
    if (!tenantId) throw new ForbiddenException('An active tenant context is required');
    const rows = await this.dataSource.query(
      `SELECT l.id, l.title, l."isActive", l."revokedAt", l."opensAt", l."closesAt", l."maxSubmissions", l."submissionCount", l."createdAt"
         FROM form_public_links l
        WHERE l."formVersionId" = $1 AND l."tenantId" = $2
        ORDER BY l."createdAt" DESC LIMIT 100`,
      [versionId, tenantId],
    );
    return rows.map((row: LinkRow & { id: string }) => ({ ...row, state: linkState(row) }));
  }

  async revokeLink(versionId: string, linkId: string, tenantId: string | null | undefined) {
    if (!tenantId) throw new ForbiddenException('An active tenant context is required');
    const [link] = await this.dataSource.query(
      'SELECT id FROM form_public_links WHERE id = $1 AND "formVersionId" = $2 AND "tenantId" = $3',
      [linkId, versionId, tenantId],
    );
    if (!link) throw new NotFoundException('Public link not found');
    await this.dataSource.query('UPDATE form_public_links SET "revokedAt" = COALESCE("revokedAt", now()), "isActive" = false WHERE id = $1', [linkId]);
    return { id: linkId, revoked: true };
  }

  async listLinkSubmissions(versionId: string, linkId: string, tenantId: string | null | undefined, limit: number, offset: number) {
    if (!tenantId) throw new ForbiddenException('An active tenant context is required');
    const take = Number.isInteger(limit) ? Math.min(200, Math.max(1, limit)) : 50;
    const skip = Number.isInteger(offset) ? Math.max(0, offset) : 0;
    const [link] = await this.dataSource.query(
      'SELECT id FROM form_public_links WHERE id = $1 AND "formVersionId" = $2 AND "tenantId" = $3',
      [linkId, versionId, tenantId],
    );
    if (!link) throw new NotFoundException('Public link not found');
    const [items, [{ total }]] = await Promise.all([
      this.dataSource.query(
        'SELECT id, data, "submittedAt" FROM form_public_submissions WHERE "linkId" = $1 ORDER BY "submittedAt" DESC, id DESC LIMIT $2 OFFSET $3',
        [linkId, take, skip],
      ),
      this.dataSource.query('SELECT count(*)::int AS total FROM form_public_submissions WHERE "linkId" = $1', [linkId]),
    ]);
    return { total, limit: take, offset: skip, items };
  }

  // ---------------------------------------------------------------- public endpoints

  private async findByToken(token: string): Promise<LinkLookup | null> {
    if (!isValidPublicToken(token)) return null;
    const [row] = await this.dataSource.query(
      `SELECT l.id, l."tenantId", l."formVersionId", l.title, l."isActive", l."revokedAt", l."opensAt", l."closesAt",
              l."maxSubmissions", l."submissionCount", to_jsonb(fd)->>'name' AS "formName", to_jsonb(fv)->'schema' AS schema
         FROM form_public_links l
         JOIN form_versions fv ON fv.id = l."formVersionId" AND fv."tenantId" = l."tenantId"
                              AND upper(COALESCE(to_jsonb(fv)->>'status', '')) = 'PUBLISHED'
         JOIN form_definitions fd ON fd.id = fv."definitionId" AND fd."tenantId" = fv."tenantId"
         JOIN tenants t ON t.id = l."tenantId" AND t.status = 'ACTIVE'
        WHERE l."tokenHash" = $1`,
      [hashPublicToken(token)],
    );
    return row ?? null;
  }

  // Column names of form_versions/form_definitions (status, schema, name) are read through to_jsonb(): if one of them
  // is named differently the link simply reports "not valid" instead of failing the whole query.

  /** What the public page needs. The schema is only returned while the link is open. */
  async getPublicForm(token: string) {
    const row = await this.findByToken(token);
    if (!row) throw new NotFoundException('This form link is not valid');
    const state = linkState(row);
    return {
      state,
      title: row.title ?? row.formName ?? null,
      opensAt: row.opensAt,
      closesAt: row.closesAt,
      schema: state === 'OPEN' ? publicSchemaView(row.schema) : null,
    };
  }

  async submit(token: string, data: Record<string, unknown>, honeypot: string | undefined, ip: string | undefined) {
    const row = await this.findByToken(token);
    if (!row) throw new NotFoundException('This form link is not valid');
    // A filled honeypot means a bot: pretend it worked, store nothing, count nothing.
    if (honeypot && honeypot.trim().length > 0) return { received: true };

    const state = linkState(row);
    if (state === 'NOT_OPEN') throw new BadRequestException('This form is not open yet');
    if (state !== 'OPEN') throw new GoneException('This form is no longer accepting responses');

    validateFormSubmission(row.schema, data);

    const ipHash = hashClientIp(ip, process.env.FSB_PUBLIC_FORM_SALT ?? process.env.JWT_SECRET ?? 'fsb-public-form');
    await this.dataSource.transaction(async manager => {
      // Lock the link so the response cap and the closing time are enforced exactly under concurrent submissions.
      const [locked] = await manager.query(
        `SELECT id, "isActive", "revokedAt", "opensAt", "closesAt", "maxSubmissions", "submissionCount"
           FROM form_public_links WHERE id = $1 FOR UPDATE`,
        [row.id],
      );
      if (!locked || linkState(locked) !== 'OPEN') throw new GoneException('This form is no longer accepting responses');
      // The link row lock serializes submissions, so the per-IP hourly cap is race-safe across API instances.
      if (ipHash) {
        const [{ recent }] = await manager.query(
          `SELECT count(*)::int AS recent FROM form_public_submissions
            WHERE "linkId" = $1 AND "ipHash" = $2 AND "submittedAt" > now() - interval '1 hour'`,
          [row.id, ipHash],
        );
        if (recent >= publicIpLimitPerHour()) throw new HttpException('Too many responses from this network. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
      }
      await manager.query('UPDATE form_public_links SET "submissionCount" = "submissionCount" + 1 WHERE id = $1', [row.id]);
      await manager.query(
        `INSERT INTO form_public_submissions ("linkId","tenantId","formVersionId",data,"ipHash") VALUES ($1,$2,$3,$4::jsonb,$5)`,
        [row.id, row.tenantId, row.formVersionId, JSON.stringify(data), ipHash],
      );
    });
    return { received: true };
  }
}
