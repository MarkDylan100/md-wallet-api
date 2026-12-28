-- Projects (apps) that use this wallet. Each calls the API with its own key and has its own
-- payment gateway credentials, callback URL and data.
CREATE TABLE IF NOT EXISTS projects (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(40) NOT NULL,
    name VARCHAR(120) NOT NULL,
    -- SHA-256 of the API key; the key itself is shown once when it is created
    api_key_hash CHAR(64) NOT NULL,
    -- First characters of the key, to tell keys apart in logs and lists
    api_key_hint VARCHAR(16) NOT NULL,
    -- Told (POST, signed) when a payment succeeds; NULL: the project polls instead
    callback_url VARCHAR(500) NULL DEFAULT NULL,
    -- Signs callbacks (HMAC-SHA256), encrypted with WALLET_ENCRYPTION_KEY
    callback_secret_enc TEXT NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'PHP',
    status ENUM('active', 'disabled') NOT NULL DEFAULT 'active',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_projects_slug (slug),
    UNIQUE KEY uq_projects_api_key (api_key_hash)
);

-- A project's payment gateway accounts (PayMongo today; others can be added in src/gateways)
CREATE TABLE IF NOT EXISTS project_gateways (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id INT NOT NULL,
    gateway VARCHAR(30) NOT NULL,
    -- test (sandbox) or live, worked out from the credentials when they are saved
    mode ENUM('test', 'live') NOT NULL DEFAULT 'test',
    -- JSON with the gateway's keys, encrypted with WALLET_ENCRYPTION_KEY
    credentials_enc TEXT NOT NULL,
    -- Used when a checkout does not name a gateway
    is_default TINYINT(1) NOT NULL DEFAULT 0,
    status ENUM('active', 'disabled') NOT NULL DEFAULT 'active',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_project_gateways (project_id, gateway),
    CONSTRAINT fk_project_gateways_project FOREIGN KEY (project_id) REFERENCES projects (id)
);
