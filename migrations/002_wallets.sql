-- Wallets and their ledger. An owner is the project's own key for a user, e.g. customer-12 or
-- worker:<uuid>; the same owner in two projects is two different wallets.
CREATE TABLE IF NOT EXISTS wallets (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id INT NOT NULL,
    owner VARCHAR(255) NOT NULL,
    balance DECIMAL(14,2) NOT NULL DEFAULT 0,
    previous_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
    status ENUM('active', 'frozen', 'inactive', 'disabled') NOT NULL DEFAULT 'active',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_wallets_owner (project_id, owner),
    CONSTRAINT fk_wallets_project FOREIGN KEY (project_id) REFERENCES projects (id)
);

-- Every credit and debit. The reference is the idempotency key: it is applied once per project.
CREATE TABLE IF NOT EXISTS transactions (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id INT NOT NULL,
    wallet_id INT NOT NULL,
    transaction_type ENUM('debit', 'credit') NOT NULL,
    amount DECIMAL(14,2) NOT NULL,
    reference VARCHAR(255) NOT NULL,
    balance_before DECIMAL(14,2) NOT NULL,
    balance_after DECIMAL(14,2) NOT NULL,
    note VARCHAR(255) NULL DEFAULT NULL,
    source VARCHAR(30) NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_transactions_reference (project_id, reference),
    KEY idx_transactions_wallet_created (wallet_id, created_at),
    CONSTRAINT fk_transactions_wallet FOREIGN KEY (wallet_id) REFERENCES wallets (id)
);
