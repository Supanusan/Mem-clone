-- AlterTable: add dimension and provider metadata, convert fixed vector(1536) to unconstrained vector
ALTER TABLE "note_embeddings"
  ADD COLUMN "dimension" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'legacy';

ALTER TABLE "note_embeddings"
  ALTER COLUMN "embedding" TYPE vector USING "embedding"::vector;

-- Backfill dimension from stored vectors and tag pre-migration rows as legacy
UPDATE "note_embeddings"
SET
  "dimension" = COALESCE(vector_dims("embedding"), 0),
  "provider" = CASE
    WHEN "model" IN ('openai', 'gemini', 'ollama') THEN "model"
    ELSE 'legacy'
  END,
  "model" = CASE
    WHEN "model" LIKE 'legacy:%' THEN "model"
    ELSE 'legacy:' || "model"
  END;

-- CreateIndex
CREATE INDEX "note_embeddings_user_id_provider_model_dimension_idx"
  ON "note_embeddings"("user_id", "provider", "model", "dimension");

-- Partial expression HNSW indexes for common vector dimensions (pgvector HNSW limit: 2000 dims)
CREATE INDEX IF NOT EXISTS "note_embeddings_hnsw_768_idx"
  ON "note_embeddings" USING hnsw (("embedding"::vector(768)) vector_cosine_ops)
  WHERE "dimension" = 768 AND "embedding" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "note_embeddings_hnsw_1024_idx"
  ON "note_embeddings" USING hnsw (("embedding"::vector(1024)) vector_cosine_ops)
  WHERE "dimension" = 1024 AND "embedding" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "note_embeddings_hnsw_1536_idx"
  ON "note_embeddings" USING hnsw (("embedding"::vector(1536)) vector_cosine_ops)
  WHERE "dimension" = 1536 AND "embedding" IS NOT NULL;
