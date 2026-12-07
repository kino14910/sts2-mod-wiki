-- 0001_section_translations
-- Splits language-agnostic sections from per-locale translations.
-- Safe on fresh databases (schema.sql already created the final shape) and on legacy databases.

CREATE TABLE IF NOT EXISTS wiki_section_translations (
	id text PRIMARY KEY,
	section_id text NOT NULL REFERENCES wiki_sections(id) ON DELETE RESTRICT,
	locale text NOT NULL CHECK (locale IN ('eng', 'zhs')),
	title text NOT NULL DEFAULT '',
	content text NOT NULL DEFAULT '',
	status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
	current_revision_id text,
	version integer NOT NULL DEFAULT 0,
	created_at text NOT NULL DEFAULT wiki_now(),
	updated_at text NOT NULL DEFAULT wiki_now(),
	UNIQUE (section_id, locale)
);

ALTER TABLE wiki_sections ADD COLUMN IF NOT EXISTS heading_level integer NOT NULL DEFAULT 2;
ALTER TABLE wiki_sections ADD COLUMN IF NOT EXISTS created_at text NOT NULL DEFAULT wiki_now();
ALTER TABLE wiki_revisions ADD COLUMN IF NOT EXISTS translation_id text;
ALTER TABLE wiki_revisions ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '';
ALTER TABLE wiki_edit_proposals ADD COLUMN IF NOT EXISTS translation_id text;
ALTER TABLE wiki_edit_proposals ADD COLUMN IF NOT EXISTS proposed_title text NOT NULL DEFAULT '';
ALTER TABLE wiki_section_sources ADD COLUMN IF NOT EXISTS translation_id text;
ALTER TABLE wiki_source_updates ADD COLUMN IF NOT EXISTS translation_id text;

DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM information_schema.columns
		WHERE table_name = 'wiki_sections' AND column_name = 'current_revision_id'
	) THEN
		-- One English translation per legacy section that owns content, carrying revision and version.
		INSERT INTO wiki_section_translations
			(id, section_id, locale, title, content, status, current_revision_id, version, created_at, updated_at)
		SELECT 'tr:' || s.id || ':eng', s.id, 'eng', '', COALESCE(r.content, ''),
			CASE WHEN s.current_revision_id IS NULL THEN 'draft' ELSE 'published' END,
			s.current_revision_id, s.version, s.updated_at, s.updated_at
		FROM wiki_sections s
		LEFT JOIN wiki_revisions r ON r.id = s.current_revision_id
		WHERE (
			EXISTS (SELECT 1 FROM wiki_revisions x WHERE x.section_id = s.id)
			OR EXISTS (SELECT 1 FROM wiki_edit_proposals p WHERE p.section_id = s.id)
			OR EXISTS (SELECT 1 FROM wiki_section_sources src WHERE src.section_id = s.id)
			OR EXISTS (SELECT 1 FROM wiki_source_updates u WHERE u.section_id = s.id)
		)
		AND NOT EXISTS (
			SELECT 1 FROM wiki_section_translations t WHERE t.section_id = s.id AND t.locale = 'eng'
		);

		UPDATE wiki_revisions r SET translation_id = COALESCE(
			(SELECT t.id FROM wiki_section_translations t WHERE t.section_id = r.section_id AND t.locale = 'eng'),
			'tr:' || r.section_id || ':eng'
		) WHERE r.translation_id IS NULL;
		UPDATE wiki_edit_proposals p SET translation_id = COALESCE(
			(SELECT t.id FROM wiki_section_translations t WHERE t.section_id = p.section_id AND t.locale = 'eng'),
			'tr:' || p.section_id || ':eng'
		) WHERE p.translation_id IS NULL;
		UPDATE wiki_section_sources src SET translation_id = COALESCE(
			(SELECT t.id FROM wiki_section_translations t WHERE t.section_id = src.section_id AND t.locale = 'eng'),
			'tr:' || src.section_id || ':eng'
		) WHERE src.translation_id IS NULL;
		UPDATE wiki_source_updates u SET translation_id = COALESCE(
			(SELECT t.id FROM wiki_section_translations t WHERE t.section_id = u.section_id AND t.locale = 'eng'),
			'tr:' || u.section_id || ':eng'
		) WHERE u.translation_id IS NULL;
	END IF;
END;
$$;

-- Legacy constraints and indexes that referenced the removed section-level columns.
DO $$
DECLARE
	target record;
BEGIN
	FOR target IN
		SELECT con.conname AS name, rel.relname AS table_name
		FROM pg_constraint con
		JOIN pg_class rel ON rel.oid = con.conrelid
		WHERE rel.relname IN (
			'wiki_sections', 'wiki_revisions', 'wiki_edit_proposals', 'wiki_section_sources', 'wiki_source_updates'
		)
		AND con.contype IN ('u', 'f')
		AND EXISTS (
			SELECT 1
			FROM unnest(con.conkey) AS key
			JOIN pg_attribute attr ON attr.attrelid = con.conrelid AND attr.attnum = key
			WHERE attr.attname IN ('section_id', 'current_revision_id')
		)
	LOOP
		EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', target.table_name, target.name);
	END LOOP;

	FOR target IN
		SELECT index_class.relname AS name
		FROM pg_index idx
		JOIN pg_class table_class ON table_class.oid = idx.indrelid
		JOIN pg_class index_class ON index_class.oid = idx.indexrelid
		WHERE table_class.relname IN (
			'wiki_sections', 'wiki_revisions', 'wiki_edit_proposals', 'wiki_section_sources', 'wiki_source_updates'
		)
		AND NOT idx.indisprimary
		AND NOT EXISTS (SELECT 1 FROM pg_constraint con WHERE con.conindid = idx.indexrelid)
		AND EXISTS (
			SELECT 1
			FROM unnest(idx.indkey) AS key
			JOIN pg_attribute attr ON attr.attrelid = idx.indrelid AND attr.attnum = key
			WHERE attr.attname IN ('section_id', 'current_revision_id', 'version')
		)
	LOOP
		EXECUTE format('DROP INDEX IF EXISTS %I', target.name);
	END LOOP;
END;
$$;

ALTER TABLE wiki_sections DROP COLUMN IF EXISTS current_revision_id;
ALTER TABLE wiki_sections DROP COLUMN IF EXISTS version;
ALTER TABLE wiki_revisions DROP COLUMN IF EXISTS section_id;
ALTER TABLE wiki_edit_proposals DROP COLUMN IF EXISTS section_id;
ALTER TABLE wiki_section_sources DROP COLUMN IF EXISTS section_id;
ALTER TABLE wiki_source_updates DROP COLUMN IF EXISTS section_id;

ALTER TABLE wiki_revisions ALTER COLUMN translation_id SET NOT NULL;
ALTER TABLE wiki_edit_proposals ALTER COLUMN translation_id SET NOT NULL;
ALTER TABLE wiki_section_sources ALTER COLUMN translation_id SET NOT NULL;
ALTER TABLE wiki_source_updates ALTER COLUMN translation_id SET NOT NULL;

DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_wiki_revisions_translation') THEN
		ALTER TABLE wiki_revisions ADD CONSTRAINT fk_wiki_revisions_translation
			FOREIGN KEY (translation_id) REFERENCES wiki_section_translations(id) ON DELETE RESTRICT;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_wiki_proposals_translation') THEN
		ALTER TABLE wiki_edit_proposals ADD CONSTRAINT fk_wiki_proposals_translation
			FOREIGN KEY (translation_id) REFERENCES wiki_section_translations(id) ON DELETE RESTRICT;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_wiki_sources_translation') THEN
		ALTER TABLE wiki_section_sources ADD CONSTRAINT fk_wiki_sources_translation
			FOREIGN KEY (translation_id) REFERENCES wiki_section_translations(id) ON DELETE RESTRICT;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_wiki_source_updates_translation') THEN
		ALTER TABLE wiki_source_updates ADD CONSTRAINT fk_wiki_source_updates_translation
			FOREIGN KEY (translation_id) REFERENCES wiki_section_translations(id) ON DELETE RESTRICT;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_wiki_translations_current_revision') THEN
		ALTER TABLE wiki_section_translations ADD CONSTRAINT fk_wiki_translations_current_revision
			FOREIGN KEY (current_revision_id) REFERENCES wiki_revisions(id) ON DELETE RESTRICT;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_wiki_revisions_translation_no') THEN
		ALTER TABLE wiki_revisions ADD CONSTRAINT uq_wiki_revisions_translation_no UNIQUE (translation_id, revision_no);
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_wiki_sources_translation') THEN
		ALTER TABLE wiki_section_sources ADD CONSTRAINT uq_wiki_sources_translation UNIQUE (translation_id);
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_wiki_sections_heading_level') THEN
		ALTER TABLE wiki_sections ADD CONSTRAINT ck_wiki_sections_heading_level
			CHECK (heading_level BETWEEN 2 AND 4);
	END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_wiki_sections_page_order ON wiki_sections(page_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_wiki_translations_section ON wiki_section_translations(section_id, locale);
CREATE INDEX IF NOT EXISTS idx_wiki_translations_locale ON wiki_section_translations(locale, status);
CREATE INDEX IF NOT EXISTS idx_wiki_revisions_translation_no ON wiki_revisions(translation_id, revision_no);
CREATE INDEX IF NOT EXISTS idx_wiki_revisions_translation_created ON wiki_revisions(translation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wiki_proposals_translation_status ON wiki_edit_proposals(translation_id, status);
CREATE INDEX IF NOT EXISTS idx_wiki_section_sources_translation ON wiki_section_sources(translation_id);
CREATE INDEX IF NOT EXISTS idx_wiki_source_updates_translation ON wiki_source_updates(translation_id, status);
