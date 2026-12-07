CREATE TABLE IF NOT EXISTS users (
	id text PRIMARY KEY,
	auth_subject text NOT NULL UNIQUE,
	username text NOT NULL UNIQUE,
	nickname text,
	email text,
	password_hash text,
	role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'trusted', 'moderator', 'admin')),
	status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email ON users(email) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS wiki_pages (
	id text PRIMARY KEY,
	mod_id text,
	entity_type text CHECK (entity_type IS NULL OR entity_type IN ('card', 'relic', 'potion', 'power', 'keyword', 'character')),
	entity_id text,
	entity_mod_id text,
	slug text NOT NULL,
	page_type text NOT NULL DEFAULT 'entity' CHECK (page_type IN ('entity', 'mod')),
	identity_status text NOT NULL DEFAULT 'active' CHECK (identity_status IN ('active', 'archived')),
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	CHECK (
		(page_type = 'entity' AND entity_type IS NOT NULL AND entity_id IS NOT NULL)
		OR (page_type = 'mod' AND mod_id IS NOT NULL)
	)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wiki_pages_entity ON wiki_pages(entity_type, entity_id)
	WHERE page_type = 'entity' AND identity_status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS uq_wiki_pages_mod_slug ON wiki_pages(mod_id, slug) WHERE page_type = 'mod';

CREATE TABLE IF NOT EXISTS wiki_sections (
	id text PRIMARY KEY,
	page_id text NOT NULL REFERENCES wiki_pages(id) ON DELETE RESTRICT,
	section_key text NOT NULL,
	content_type text NOT NULL DEFAULT 'markdown' CHECK (content_type IN ('markdown', 'table', 'structured')),
	sort_order integer NOT NULL DEFAULT 0,
	heading_level integer NOT NULL DEFAULT 2 CHECK (heading_level BETWEEN 2 AND 4),
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	UNIQUE (page_id, section_key)
);

CREATE TABLE IF NOT EXISTS wiki_section_translations (
	id text PRIMARY KEY,
	section_id text NOT NULL REFERENCES wiki_sections(id) ON DELETE RESTRICT,
	locale text NOT NULL CHECK (locale IN ('eng', 'zhs')),
	title text NOT NULL DEFAULT '',
	content text NOT NULL DEFAULT '',
	status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
	current_revision_id text,
	version integer NOT NULL DEFAULT 0,
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	UNIQUE (section_id, locale)
);

CREATE TABLE IF NOT EXISTS wiki_revisions (
	id text PRIMARY KEY,
	translation_id text NOT NULL REFERENCES wiki_section_translations(id) ON DELETE RESTRICT,
	revision_no integer NOT NULL,
	parent_revision_id text REFERENCES wiki_revisions(id) ON DELETE RESTRICT,
	title text NOT NULL DEFAULT '',
	content text NOT NULL,
	summary text NOT NULL DEFAULT '',
	editor_id text REFERENCES users(id) ON DELETE SET NULL,
	source_type text NOT NULL DEFAULT 'community' CHECK (source_type IN ('mod_seed', 'mod_update', 'community', 'moderation', 'rollback')),
	source_reference text,
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	UNIQUE (translation_id, revision_no)
);

CREATE TABLE IF NOT EXISTS wiki_section_sources (
	id text PRIMARY KEY,
	translation_id text NOT NULL UNIQUE REFERENCES wiki_section_translations(id) ON DELETE RESTRICT,
	source_type text NOT NULL DEFAULT 'mod' CHECK (source_type IN ('mod')),
	source_path text NOT NULL UNIQUE,
	source_hash text NOT NULL,
	source_content text NOT NULL,
	source_mod_version text,
	source_status text NOT NULL DEFAULT 'active' CHECK (source_status IN ('active', 'deleted')),
	last_synced_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS wiki_edit_proposals (
	id text PRIMARY KEY,
	translation_id text NOT NULL REFERENCES wiki_section_translations(id) ON DELETE RESTRICT,
	base_revision_id text REFERENCES wiki_revisions(id) ON DELETE RESTRICT,
	base_version integer NOT NULL,
	proposed_title text NOT NULL DEFAULT '',
	proposed_content text NOT NULL,
	summary text NOT NULL DEFAULT '',
	submitted_by text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
	status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'conflict', 'withdrawn')),
	reviewed_by text REFERENCES users(id) ON DELETE SET NULL,
	review_note text,
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	reviewed_at text,
	published_revision_id text REFERENCES wiki_revisions(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS wiki_source_updates (
	id text PRIMARY KEY,
	source_id text NOT NULL REFERENCES wiki_section_sources(id) ON DELETE RESTRICT,
	translation_id text NOT NULL REFERENCES wiki_section_translations(id) ON DELETE RESTRICT,
	base_content text NOT NULL,
	current_content text NOT NULL,
	incoming_content text NOT NULL,
	base_hash text NOT NULL,
	incoming_hash text NOT NULL,
	incoming_mod_version text,
	status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'conflict', 'withdrawn')),
	reviewed_by text REFERENCES users(id) ON DELETE SET NULL,
	review_note text,
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	reviewed_at text,
	published_revision_id text REFERENCES wiki_revisions(id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wiki_source_updates_open ON wiki_source_updates(source_id, incoming_hash)
	WHERE status IN ('pending', 'conflict');

CREATE TABLE IF NOT EXISTS wiki_source_paths (
	source_path text PRIMARY KEY,
	source_id text NOT NULL REFERENCES wiki_section_sources(id) ON DELETE RESTRICT,
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS comments (
	id text PRIMARY KEY,
	target_type text NOT NULL CHECK (target_type IN ('card', 'relic', 'wiki_section')),
	target_id text NOT NULL,
	parent_id text REFERENCES comments(id) ON DELETE RESTRICT,
	author_name text NOT NULL,
	author_user_id text REFERENCES users(id) ON DELETE SET NULL,
	author_avatar_url text,
	author_token_hash text NOT NULL,
	author_ip_hash text,
	content text NOT NULL,
	status text NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'deleted')),
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS comment_revisions (
	id text PRIMARY KEY,
	comment_id text NOT NULL REFERENCES comments(id) ON DELETE RESTRICT,
	content text NOT NULL,
	status text NOT NULL,
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS wiki_comment_identity_archives (
	comment_id text PRIMARY KEY REFERENCES comments(id) ON DELETE RESTRICT,
	legacy_target_id text NOT NULL,
	reason text NOT NULL,
	candidates_json text NOT NULL,
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS wiki_audit_logs (
	id text PRIMARY KEY,
	actor_id text REFERENCES users(id) ON DELETE SET NULL,
	action text NOT NULL,
	target_type text NOT NULL,
	target_id text NOT NULL,
	metadata_json text NOT NULL DEFAULT '{}',
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS wiki_identity_mappings (
	entity_type text NOT NULL,
	legacy_id text NOT NULL,
	resolution text NOT NULL CHECK (resolution IN ('unique', 'ambiguous', 'missing', 'owner_mismatch')),
	owner_mod_id text,
	canonical_id text,
	candidates_json text NOT NULL,
	catalog_hash text NOT NULL,
	updated_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	PRIMARY KEY (entity_type, legacy_id)
);

CREATE TABLE IF NOT EXISTS wiki_identity_archives (
	page_id text PRIMARY KEY REFERENCES wiki_pages(id) ON DELETE RESTRICT,
	entity_type text NOT NULL,
	legacy_id text NOT NULL,
	original_mod_id text,
	original_entity_mod_id text,
	original_slug text NOT NULL,
	reason text NOT NULL,
	candidates_json text NOT NULL,
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS wiki_identity_runs (
	catalog_hash text PRIMARY KEY,
	completed_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS wiki_identity_current (
	id integer PRIMARY KEY CHECK (id = 1),
	catalog_hash text NOT NULL,
	data_epoch integer NOT NULL DEFAULT -1
);

CREATE TABLE IF NOT EXISTS wiki_identity_data_epoch (
	id integer PRIMARY KEY CHECK (id = 1),
	version integer NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO wiki_identity_data_epoch (id, version) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS auth_oauth_states (
	id text PRIMARY KEY,
	expires_at integer NOT NULL,
	created_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
	key text PRIMARY KEY,
	attempts integer NOT NULL DEFAULT 0,
	window_start integer NOT NULL
);

CREATE TRIGGER IF NOT EXISTS comment_revision_insert AFTER INSERT ON comments
BEGIN
	INSERT INTO comment_revisions (id, comment_id, content, status)
	VALUES (lower(hex(randomblob(16))), NEW.id, NEW.content, NEW.status);
END;

CREATE TRIGGER IF NOT EXISTS comment_revision_update AFTER UPDATE OF content, status ON comments
WHEN OLD.content IS NOT NEW.content OR OLD.status IS NOT NEW.status
BEGIN
	INSERT INTO comment_revisions (id, comment_id, content, status)
	VALUES (lower(hex(randomblob(16))), NEW.id, NEW.content, NEW.status);
END;

CREATE TRIGGER IF NOT EXISTS wiki_identity_page_insert AFTER INSERT ON wiki_pages
BEGIN
	UPDATE wiki_identity_data_epoch SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS wiki_identity_page_delete AFTER DELETE ON wiki_pages
BEGIN
	UPDATE wiki_identity_data_epoch SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS wiki_identity_page_update AFTER UPDATE OF entity_type, entity_id, entity_mod_id, mod_id, identity_status ON wiki_pages
BEGIN
	UPDATE wiki_identity_data_epoch SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS wiki_identity_comment_insert AFTER INSERT ON comments
BEGIN
	UPDATE wiki_identity_data_epoch SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS wiki_identity_comment_delete AFTER DELETE ON comments
BEGIN
	UPDATE wiki_identity_data_epoch SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS wiki_identity_comment_update AFTER UPDATE OF target_type, target_id ON comments
BEGIN
	UPDATE wiki_identity_data_epoch SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS wiki_identity_mapping_insert AFTER INSERT ON wiki_identity_mappings
BEGIN
	UPDATE wiki_identity_data_epoch SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS wiki_identity_mapping_update AFTER UPDATE ON wiki_identity_mappings
BEGIN
	UPDATE wiki_identity_data_epoch SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS wiki_identity_archive_insert AFTER INSERT ON wiki_identity_archives
BEGIN
	UPDATE wiki_identity_data_epoch SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS wiki_identity_comment_archive_insert AFTER INSERT ON wiki_comment_identity_archives
BEGIN
	UPDATE wiki_identity_data_epoch SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS wiki_identity_comment_archive_delete AFTER DELETE ON wiki_comment_identity_archives
BEGIN
	UPDATE wiki_identity_data_epoch SET version = version + 1 WHERE id = 1;
END;
