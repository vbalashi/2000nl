BEGIN;

-- Only an operator's completed state copy may establish this relationship.
CREATE TABLE private.training_links (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_entry_id uuid NOT NULL REFERENCES public.word_entries(id),
  target_entry_id uuid NOT NULL REFERENCES public.word_entries(id),
  run_id uuid NOT NULL,
  PRIMARY KEY (user_id,source_entry_id),
  UNIQUE (user_id,target_entry_id),
  CHECK (source_entry_id <> target_entry_id)
);
REVOKE ALL ON private.training_links FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.training_links ENABLE ROW LEVEL SECURITY;

-- Initial presentation is canonical. The answer migration supplies the history.
CREATE FUNCTION private.training_link_last_display_v1(
  p_user_id uuid,p_entry_id uuid,p_card_type_id text,p_run_id uuid
) RETURNS uuid LANGUAGE sql STABLE SET search_path = pg_catalog AS $$ SELECT NULL::uuid $$;

CREATE FUNCTION private.training_link_display_v1(
  p_user_id uuid,p_entry_id uuid,p_card_type_id text
) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
  SELECT CASE WHEN
    private.training_link_last_display_v1(l.user_id,l.target_entry_id,p_card_type_id,l.run_id) = l.target_entry_id
    AND NOT coalesce((s.material_preferences->'disabledDictionaryIds') ? src.dictionary_id::text,false)
    AND private.entry_access_v1(l.user_id,l.source_entry_id,'train')
    THEN l.source_entry_id ELSE l.target_entry_id END
  FROM private.training_links l
  JOIN public.word_entries src ON src.id=l.source_entry_id
  JOIN public.word_entries dst ON dst.id=l.target_entry_id
  JOIN public.user_settings s ON s.user_id=l.user_id
  WHERE l.user_id=p_user_id AND l.target_entry_id=p_entry_id
    AND src.language_code=dst.language_code
    AND NOT coalesce((s.material_preferences->'disabledDictionaryIds') ? dst.dictionary_id::text,false)
    AND private.entry_access_v1(l.user_id,l.target_entry_id,'train')
$$;

CREATE FUNCTION public.training_presentation(
  p_user_id uuid,p_entry_id uuid,p_card_type_id text,p_state_revision uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
DECLARE
  shown uuid;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id
     OR NOT public.check_first_party_session_v1()
     OR p_card_type_id IS NULL OR p_card_type_id NOT IN ('word-to-definition','definition-to-word')
     OR NOT EXISTS (
       SELECT FROM private.training_links l
       WHERE l.user_id=p_user_id AND l.target_entry_id=p_entry_id
     ) THEN RETURN NULL; END IF;
  IF (SELECT state_revision FROM public.user_card_status
      WHERE user_id=p_user_id AND entry_id=p_entry_id AND card_type_id=p_card_type_id)
     IS DISTINCT FROM p_state_revision THEN RETURN NULL; END IF;
  shown := private.training_link_display_v1(p_user_id,p_entry_id,p_card_type_id);
  RETURN (SELECT jsonb_build_object('entryId',w.id,'dictionaryId',d.id,
             'dictionaryName',d.name,'sourceVersion',w.content_version)
          FROM public.word_entries w JOIN public.dictionaries d ON d.id=w.dictionary_id
          WHERE w.id=shown);
END
$$;
REVOKE ALL ON FUNCTION private.training_link_last_display_v1(uuid,uuid,text,uuid),
  private.training_link_display_v1(uuid,uuid,text),
  public.training_presentation(uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.training_presentation(uuid,uuid,text,uuid) TO authenticated;
-- A training-group lookup can also arrive without a current-card permit.
-- Never use a sibling in the disabled source dictionary to reopen its group.
-- Browse and game permissions remain independent of training preferences.
CREATE OR REPLACE FUNCTION public.read_platform_v2_training_group(
  p_user_id uuid, p_entry_id uuid, p_group_entry_bound integer DEFAULT 50
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT FROM public.user_settings s
    JOIN public.word_entries w ON w.id=p_entry_id
    WHERE s.user_id=p_user_id AND (s.material_preferences->'disabledDictionaryIds') ? w.dictionary_id::text
      AND EXISTS (
        SELECT FROM private.training_links l
        JOIN public.word_entries src ON src.id=l.source_entry_id
        WHERE l.user_id=s.user_id AND src.dictionary_id=w.dictionary_id
      )
  ) THEN RETURN jsonb_build_object('error','entry_not_accessible'); END IF;
  RETURN private.attach_platform_v2_presentation_identity_v1(
    private.read_platform_v2_training_group_base_v1(p_user_id,p_entry_id,p_group_entry_bound),
    p_user_id,false);
END
$$;
COMMIT;
