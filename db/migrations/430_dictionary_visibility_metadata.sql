BEGIN;

-- Legacy readers still use dictionaries.visibility as a projection of publication.
-- Give Admin its own value so metadata updates cannot grant or revoke access.
ALTER TABLE public.dictionaries
  ADD COLUMN admin_visibility text CHECK (admin_visibility IN ('system', 'private', 'shared', 'public'));

UPDATE public.dictionaries SET admin_visibility = visibility;

CREATE FUNCTION private.initialize_dictionary_admin_visibility() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.admin_visibility := COALESCE(NEW.admin_visibility, NEW.visibility);
  RETURN NEW;
END;
$$;

-- PostgreSQL runs triggers of the same kind in name order. Initialize from the
-- compatibility value after trg_dictionary_publication_visibility normalizes it.
CREATE TRIGGER z_initialize_dictionary_admin_visibility
BEFORE INSERT ON public.dictionaries
FOR EACH ROW EXECUTE FUNCTION private.initialize_dictionary_admin_visibility();

ALTER TABLE public.dictionaries ALTER COLUMN admin_visibility SET NOT NULL;
COMMENT ON COLUMN public.dictionaries.admin_visibility IS
  'Admin dictionary metadata. Reader access is determined by publication and entitlements.';

COMMIT;
