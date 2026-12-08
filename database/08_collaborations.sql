-- Phase 7B (DEC-05 / FB-06): Scoped inter-committee collaborations on specific tasks/events.
-- Additive and idempotent for existing MariaDB 10.4 databases.
USE committee_db;

CREATE TABLE IF NOT EXISTS collaborations (
  collaboration_id     VARCHAR(64)  NOT NULL,
  resource_type        VARCHAR(10)  NOT NULL,
  resource_id          VARCHAR(64)  NOT NULL,
  owner_committee_id   VARCHAR(64)  NOT NULL,
  partner_committee_id VARCHAR(64)  NOT NULL,
  status               VARCHAR(12)  NOT NULL DEFAULT 'pending',
  requested_by         VARCHAR(64)  NOT NULL,
  owner_approved_by    VARCHAR(64)  NULL,
  partner_approved_by  VARCHAR(64)  NULL,
  admin_approved_by    VARCHAR(64)  NULL,
  revoked_by           VARCHAR(64)  NULL,
  note                 VARCHAR(255) NULL,
  revision             INT          NOT NULL DEFAULT 0,
  created_at           DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT pk_collaborations PRIMARY KEY (collaboration_id),
  CONSTRAINT uq_collab_resource_partner UNIQUE (resource_type, resource_id, partner_committee_id),
  CONSTRAINT fk_collab_owner FOREIGN KEY (owner_committee_id) REFERENCES committees(committee_id) ON DELETE CASCADE,
  CONSTRAINT fk_collab_partner FOREIGN KEY (partner_committee_id) REFERENCES committees(committee_id) ON DELETE CASCADE,
  CONSTRAINT fk_collab_requested_by FOREIGN KEY (requested_by) REFERENCES users(user_id),
  CONSTRAINT fk_collab_owner_approved FOREIGN KEY (owner_approved_by) REFERENCES users(user_id),
  CONSTRAINT fk_collab_partner_approved FOREIGN KEY (partner_approved_by) REFERENCES users(user_id),
  CONSTRAINT fk_collab_admin_approved FOREIGN KEY (admin_approved_by) REFERENCES users(user_id),
  CONSTRAINT fk_collab_revoked_by FOREIGN KEY (revoked_by) REFERENCES users(user_id),
  CONSTRAINT ck_collab_type CHECK (resource_type IN ('task','event')),
  CONSTRAINT ck_collab_status CHECK (status IN ('pending','approved','rejected','revoked')),
  CONSTRAINT ck_collab_revision CHECK (revision >= 0),
  CONSTRAINT ck_collab_distinct_committees CHECK (owner_committee_id <> partner_committee_id)
) ENGINE=InnoDB;

CREATE INDEX IF NOT EXISTS idx_collab_owner    ON collaborations (owner_committee_id, status);
CREATE INDEX IF NOT EXISTS idx_collab_partner  ON collaborations (partner_committee_id, status);
CREATE INDEX IF NOT EXISTS idx_collab_resource ON collaborations (resource_type, resource_id, status);
