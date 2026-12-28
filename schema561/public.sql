-- Only approved exhibit copy and links enter this database.
CREATE TABLE IF NOT EXISTS place (
 place_id TEXT PRIMARY KEY NOT NULL, label TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS item (
 item_id TEXT PRIMARY KEY NOT NULL, place_id TEXT NOT NULL REFERENCES place,
 description TEXT NOT NULL CHECK(length(trim(description))>0)
);
CREATE TABLE IF NOT EXISTS source (
 source_id TEXT PRIMARY KEY NOT NULL, url TEXT NOT NULL CHECK(url GLOB 'https://?*')
);
CREATE TABLE IF NOT EXISTS item_source (
 item_id TEXT NOT NULL REFERENCES item, source_id TEXT NOT NULL REFERENCES source,
 position INTEGER NOT NULL CHECK(typeof(position)='integer' AND position>0),
 PRIMARY KEY(item_id,source_id), UNIQUE(item_id,position)
);
