-- Phase 6: public (unauthenticated) form links with an opening window, a response cap and per-IP limits.
-- Public responses live in their own table: form_submissions requires an authenticated submitter and drives workflow
-- tenant triggers, neither of which applies to anonymous intake.
BEGIN;

CREATE TABLE form_public_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenantId" uuid NOT NULL,
  "formVersionId" uuid NOT NULL,
  "tokenHash" char(64) NOT NULL UNIQUE,
  title varchar(160) NULL,
  "isActive" boolean NOT NULL DEFAULT true,
  "opensAt" timestamptz NULL,
  "closesAt" timestamptz NULL,
  "maxSubmissions" integer NULL,
  "submissionCount" integer NOT NULL DEFAULT 0,
  "createdByUserId" uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "revokedAt" timestamptz NULL,
  CONSTRAINT "FK_form_public_links_version_tenant" FOREIGN KEY ("formVersionId", "tenantId")
    REFERENCES form_versions(id, "tenantId") ON DELETE RESTRICT,
  CONSTRAINT "CK_form_public_links_hash" CHECK ("tokenHash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "CK_form_public_links_window" CHECK ("opensAt" IS NULL OR "closesAt" IS NULL OR "closesAt" > "opensAt"),
  CONSTRAINT "CK_form_public_links_cap" CHECK ("maxSubmissions" IS NULL OR "maxSubmissions" BETWEEN 1 AND 100000),
  CONSTRAINT "CK_form_public_links_count" CHECK ("submissionCount" >= 0)
);

CREATE INDEX "IDX_form_public_links_version" ON form_public_links("formVersionId", "createdAt" DESC);
CREATE INDEX "IDX_form_public_links_tenant" ON form_public_links("tenantId");

CREATE TABLE form_public_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "linkId" uuid NOT NULL REFERENCES form_public_links(id) ON DELETE RESTRICT,
  "tenantId" uuid NOT NULL,
  "formVersionId" uuid NOT NULL,
  data jsonb NOT NULL,
  "ipHash" varchar(32) NULL,
  "submittedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "FK_form_public_submissions_version_tenant" FOREIGN KEY ("formVersionId", "tenantId")
    REFERENCES form_versions(id, "tenantId") ON DELETE RESTRICT,
  CONSTRAINT "CK_form_public_submissions_size" CHECK (octet_length(data::text) <= 200000)
);

CREATE INDEX "IDX_form_public_submissions_link" ON form_public_submissions("linkId", "submittedAt" DESC);
CREATE INDEX "IDX_form_public_submissions_ip" ON form_public_submissions("linkId", "ipHash", "submittedAt" DESC) WHERE "ipHash" IS NOT NULL;

COMMIT;
