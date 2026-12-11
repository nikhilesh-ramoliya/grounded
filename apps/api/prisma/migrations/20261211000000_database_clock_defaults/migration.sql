-- Same value as now(), but Prisma leaves a dbgenerated default to the database instead of sending the application clock.
ALTER TABLE users ALTER COLUMN created_at SET DEFAULT transaction_timestamp();
ALTER TABLE sessions ALTER COLUMN created_at SET DEFAULT transaction_timestamp();
ALTER TABLE documents ALTER COLUMN created_at SET DEFAULT transaction_timestamp();
ALTER TABLE documents ALTER COLUMN updated_at SET DEFAULT transaction_timestamp();
ALTER TABLE document_versions ALTER COLUMN run_after SET DEFAULT transaction_timestamp();
ALTER TABLE document_versions ALTER COLUMN created_at SET DEFAULT transaction_timestamp();
ALTER TABLE conversations ALTER COLUMN created_at SET DEFAULT transaction_timestamp();
ALTER TABLE conversations ALTER COLUMN updated_at SET DEFAULT transaction_timestamp();
ALTER TABLE messages ALTER COLUMN created_at SET DEFAULT transaction_timestamp();
