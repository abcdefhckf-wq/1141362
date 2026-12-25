CREATE TABLE users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    emp_no        TEXT    NOT NULL UNIQUE,      -- login ID
    password_hash TEXT    NOT NULL,
    name          TEXT    NOT NULL,
    title         TEXT    NOT NULL,
    role          INTEGER NOT NULL DEFAULT 1,   -- 0 manager, 1 QC staff
    is_active     INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT    NOT NULL
);

CREATE TABLE products (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    part_no    TEXT    NOT NULL UNIQUE,
    name       TEXT    NOT NULL,
    customer   TEXT,
    is_active  INTEGER NOT NULL DEFAULT 1,
    created_at TEXT    NOT NULL,
    updated_at TEXT
);

CREATE TABLE departments (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL UNIQUE,
    contact    TEXT    NOT NULL,                -- contact person, free text
    ext        TEXT    NOT NULL,                -- 4-digit extension
    is_active  INTEGER NOT NULL DEFAULT 1,
    created_at TEXT    NOT NULL,
    updated_at TEXT
);

CREATE TABLE defect_types (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL UNIQUE,
    is_active  INTEGER NOT NULL DEFAULT 1,
    created_at TEXT    NOT NULL,
    updated_at TEXT
);

CREATE TABLE issues (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    issue_no       TEXT    NOT NULL UNIQUE,     -- QI-YYMM-NNN
    found_at       TEXT    NOT NULL,
    reporter       TEXT    NOT NULL,            -- free text, reporter does not log in
    line           TEXT    NOT NULL,            -- free text
    station        TEXT,
    product_id     INTEGER NOT NULL REFERENCES products(id),
    lot_no         TEXT,
    defect_type_id INTEGER NOT NULL REFERENCES defect_types(id),
    description    TEXT    NOT NULL,
    qty            INTEGER NOT NULL,
    status         TEXT    NOT NULL DEFAULT '待處理', -- 待處理 / 處理中 / 已結案 / 不成立
    dept_id        INTEGER REFERENCES departments(id),  -- latest assignment only
    assigned_by    INTEGER REFERENCES users(id),
    assigned_at    TEXT,
    resolution     TEXT,                        -- countermeasure, or reason when 不成立
    closed_by      INTEGER REFERENCES users(id),
    closed_at      TEXT,
    created_by     INTEGER NOT NULL REFERENCES users(id),
    created_at     TEXT    NOT NULL,
    updated_at     TEXT
);

-- ===== CR-01 對策確認與退回（改版新增）=====
-- issues 新增欄位：legacy_closed INTEGER NOT NULL DEFAULT 0   -- 1 = 改版前以舊流程結案（未經確認）
-- issues.status 新增值：待確認

CREATE TABLE issue_assignments (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    issue_id        INTEGER NOT NULL REFERENCES issues(id),
    seq             INTEGER NOT NULL,           -- 第幾手，從 1 起
    dept_id         INTEGER NOT NULL REFERENCES departments(id),
    assigned_by     INTEGER NOT NULL REFERENCES users(id),
    assigned_at     TEXT    NOT NULL,
    ended_at        TEXT,                       -- 這一手結束的時間，進行中為 NULL
    end_type        TEXT,                       -- 改派 / 結案 / 不成立
    reassign_reason TEXT,                       -- end_type = 改派 時必填
    UNIQUE (issue_id, seq)
);

CREATE TABLE countermeasures (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    issue_id      INTEGER NOT NULL REFERENCES issues(id),
    round         INTEGER NOT NULL,             -- 第幾輪，從 1 起；退回後再提交就是下一輪
    assignment_id INTEGER NOT NULL REFERENCES issue_assignments(id),
    temp_action   TEXT    NOT NULL,             -- 暫時對策
    perm_action   TEXT    NOT NULL,             -- 長期對策
    submitted_by  INTEGER NOT NULL REFERENCES users(id),
    submitted_at  TEXT    NOT NULL,
    review_due    TEXT    NOT NULL,             -- 預計確認日 YYYY-MM-DD
    reviewed_by   INTEGER REFERENCES users(id),
    reviewed_at   TEXT,
    result        TEXT,                         -- 有效 / 無效；NULL = 待確認
    review_note   TEXT,                         -- result = 無效 時必填
    UNIQUE (issue_id, round)
);
