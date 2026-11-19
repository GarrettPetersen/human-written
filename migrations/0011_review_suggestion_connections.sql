ALTER TABLE review_suggestions
ADD COLUMN connection_id TEXT REFERENCES review_connections(id) ON DELETE SET NULL;

WITH sources AS (
  SELECT batches.document_id, connections.user_id, batches.created_at,
    MIN(connections.id) AS connection_id, MIN(connections.label) AS label
  FROM review_batches AS batches
  JOIN review_connections AS connections ON connections.id = batches.connection_id
  GROUP BY batches.document_id, connections.user_id, batches.created_at
  HAVING COUNT(DISTINCT connections.id) = 1
)
UPDATE review_suggestions AS suggestions
SET connection_id = sources.connection_id
FROM sources
WHERE suggestions.document_id = sources.document_id
  AND suggestions.user_id = sources.user_id
  AND suggestions.created_at = sources.created_at
  AND suggestions.reviewer = sources.label
  AND suggestions.context_before IS NOT NULL;
