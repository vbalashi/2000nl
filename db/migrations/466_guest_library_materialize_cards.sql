BEGIN;

CREATE OR REPLACE FUNCTION public.guest_library(p_slug text,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  selected_slug text;
  catalog jsonb;
  selected_words jsonb;
BEGIN
  IF p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$'
    OR NOT EXISTS (SELECT FROM private.access_policy WHERE singleton AND guests_enabled FOR SHARE) THEN
    RETURN '{"error":"login_required"}';
  END IF;
  PERFORM FROM private.guest_sessions
    WHERE digest=p_digest AND metered_by IS NULL AND expires_at>now() FOR SHARE;
  IF NOT FOUND THEN RETURN '{"error":"login_required"}'; END IF;

  IF p_slug IS NOT NULL THEN
    selected_slug:=private.guest_canonical_slug(p_slug);
    IF selected_slug IS NULL THEN RETURN '{"error":"not_found"}'; END IF;
  END IF;

  -- Resolve dictionary eligibility once before grouping the published topics.
  WITH published AS MATERIALIZED (
    SELECT slug FROM private.guest_collections WHERE slug=private.guest_canonical_slug(slug)
  ), cards AS MATERIALIZED (
    SELECT slug,name,language_code,level,word,definition,example,position,entry_id
    FROM private.guest_active_cards
  ), topics AS (
    SELECT c.slug,
      jsonb_build_object('slug',c.slug,'title',c.name,'language',c.language_code,'level',c.level,
        'count',count(*),'started',count(r.entry_id),
        'gamesAvailable',c.language_code='nl' AND count(DISTINCT c.word)>=3) AS summary,
      jsonb_agg(jsonb_build_object('word',c.word,'definition',c.definition,
        'example',c.example,'started',r.entry_id IS NOT NULL) ORDER BY c.position)
        FILTER (WHERE c.slug=selected_slug) AS words
    FROM published p JOIN cards c ON c.slug=p.slug
    LEFT JOIN private.guest_reviews r ON r.digest=p_digest AND r.entry_id=c.entry_id
    GROUP BY c.slug,c.name,c.language_code,c.level
  )
  SELECT (SELECT jsonb_agg(summary ORDER BY slug) FROM topics),
         (SELECT words FROM topics WHERE slug=selected_slug)
    INTO catalog,selected_words;
  IF selected_slug IS NOT NULL AND selected_words IS NULL THEN RETURN '{"error":"not_found"}'; END IF;
  RETURN jsonb_build_object('collections',coalesce(catalog,'[]'::jsonb),
                            'words',coalesce(selected_words,'[]'::jsonb));
END $$;

COMMIT;
