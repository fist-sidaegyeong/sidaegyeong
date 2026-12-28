CREATE TABLE IF NOT EXISTS source (
 source_id TEXT PRIMARY KEY NOT NULL,
 institution TEXT NOT NULL, native_id TEXT NOT NULL,
 year INTEGER NOT NULL CHECK(year BETWEEN 1920 AND 1930 AND typeof(year)='integer'),
 edition TEXT NOT NULL,
 sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
 review TEXT NOT NULL DEFAULT 'hold' CHECK(review IN ('hold','approved')),
 cloud INTEGER NOT NULL DEFAULT 0 CHECK(cloud IN (0,1)),
 team INTEGER NOT NULL DEFAULT 0 CHECK(team IN (0,1)),
 publish INTEGER NOT NULL DEFAULT 0 CHECK(publish IN (0,1)),
 model INTEGER NOT NULL DEFAULT 0 CHECK(model IN (0,1)),
 rights_basis TEXT,
 CHECK((cloud+team+publish+model=0) OR length(trim(coalesce(rights_basis,'')))>0),
 UNIQUE(institution,native_id,year,edition,sha256)
);
CREATE TABLE IF NOT EXISTS batch_source (
 batch_id TEXT NOT NULL, source_id TEXT NOT NULL REFERENCES source,
 PRIMARY KEY(batch_id,source_id)
);
CREATE TABLE IF NOT EXISTS region (
 source_id TEXT NOT NULL REFERENCES source, page INTEGER NOT NULL CHECK(page>0),
 zone TEXT NOT NULL, original TEXT, ocr TEXT, interpretation TEXT,
 PRIMARY KEY(source_id,page,zone)
);
CREATE TABLE IF NOT EXISTS place (
 place_id TEXT PRIMARY KEY NOT NULL, label TEXT NOT NULL, scene TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS item (
 item_id TEXT PRIMARY KEY NOT NULL, place_id TEXT NOT NULL REFERENCES place, label TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS evidence (
 item_id TEXT NOT NULL REFERENCES item, source_id TEXT NOT NULL REFERENCES source,
 relation TEXT NOT NULL DEFAULT 'hold' CHECK(relation IN ('hold','inferred','confirmed')),
 PRIMARY KEY(item_id,source_id)
);
