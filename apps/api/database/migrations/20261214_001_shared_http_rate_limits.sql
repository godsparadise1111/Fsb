-- Shared fixed-window HTTP rate-limit buckets for horizontally scaled API instances.
BEGIN;

CREATE TABLE fsb_http_rate_limit_buckets (
  bucket_key varchar(80) NOT NULL,
  window_start_ms bigint NOT NULL,
  hit_count integer NOT NULL DEFAULT 1,
  expires_at timestamptz NOT NULL,
  CONSTRAINT pk_fsb_http_rate_limit_buckets PRIMARY KEY (bucket_key, window_start_ms),
  CONSTRAINT ck_fsb_http_rate_limit_buckets_count CHECK (hit_count > 0)
);

CREATE INDEX idx_fsb_http_rate_limit_buckets_expiry
  ON fsb_http_rate_limit_buckets (expires_at);

COMMIT;
