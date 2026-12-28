-- Withdrawals (cash-outs paid by the project's staff, e.g. by GCash or bank transfer).
-- Requesting one holds the money (debit WD-HOLD-<reference>); rejecting or cancelling
-- refunds it (credit WD-REFUND-<reference>); approving records the transfer reference.
CREATE TABLE IF NOT EXISTS withdrawals (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id INT NOT NULL,
    reference VARCHAR(40) NOT NULL,
    wallet_id INT NOT NULL,
    owner VARCHAR(255) NOT NULL,
    amount DECIMAL(14,2) NOT NULL,
    -- Payout channel as the project names it, e.g. gcash or bank
    method VARCHAR(30) NOT NULL,
    account_name VARCHAR(120) NOT NULL,
    account_number VARCHAR(40) NOT NULL,
    bank_name VARCHAR(120) NULL DEFAULT NULL,
    status ENUM('pending', 'approved', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending',
    -- Equals owner while pending, NULL afterwards: one pending request per owner and project
    pending_owner VARCHAR(255) NULL DEFAULT NULL,
    payout_reference VARCHAR(120) NULL DEFAULT NULL,
    rejection_reason VARCHAR(500) NULL DEFAULT NULL,
    -- Who reviewed it, as the project identifies its staff (e.g. an admin id)
    reviewed_by VARCHAR(100) NULL DEFAULT NULL,
    reviewed_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_withdrawals_reference (reference),
    UNIQUE KEY uq_withdrawals_one_pending (project_id, pending_owner),
    KEY idx_withdrawals_owner_created (project_id, owner, created_at),
    KEY idx_withdrawals_status_created (project_id, status, created_at),
    CONSTRAINT fk_withdrawals_wallet FOREIGN KEY (wallet_id) REFERENCES wallets (id)
);
