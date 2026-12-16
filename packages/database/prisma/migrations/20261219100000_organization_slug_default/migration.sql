-- The database fills the slug, so an API version that does not know the column can still add organizations.
ALTER TABLE "Organization" ALTER COLUMN "slug" SET DEFAULT (gen_random_uuid())::text;
