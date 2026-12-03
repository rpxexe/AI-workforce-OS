-- Trigram matching for the inbox search (substring, any case). Built into Postgres and Neon; needs no restart.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
