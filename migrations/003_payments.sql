-- Payments: online checkouts through a gateway (source = the gateway, e.g. paymongo) and
-- payments from a wallet balance (source = wallet). purpose 'topup' credits the owner's wallet
-- when paid; any other purpose (e.g. booking) is only recorded and reported to the project.
CREATE TABLE IF NOT EXISTS payments (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id INT NOT NULL,
    reference VARCHAR(255) NOT NULL,
    owner VARCHAR(255) NULL DEFAULT NULL,
    purpose VARCHAR(30) NOT NULL DEFAULT 'payment',
    description VARCHAR(255) NULL DEFAULT NULL,
    -- The gateway's checkout id (e.g. PayMongo cs_...), or WALLET-<transaction id>
    payment_reference VARCHAR(255) NOT NULL,
    checkout_url TEXT NULL,
    amount DECIMAL(14,2) NOT NULL,
    process_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
    gross_amount DECIMAL(14,2) NOT NULL,
    amount_paid DECIMAL(14,2) NOT NULL DEFAULT 0,
    currency CHAR(3) NOT NULL DEFAULT 'PHP',
    status ENUM('pending', 'partial', 'success', 'failed', 'cancelled', 'refunded', 'expired') NOT NULL DEFAULT 'pending',
    payment_method VARCHAR(40) NULL DEFAULT NULL,
    source VARCHAR(30) NOT NULL,
    success_url VARCHAR(1000) NULL DEFAULT NULL,
    cancel_url VARCHAR(1000) NULL DEFAULT NULL,
    -- Whatever the project wants back in the callback (JSON object)
    metadata JSON NULL,
    -- Result of telling the project it was paid: ok | failed
    callback_status VARCHAR(20) NULL DEFAULT NULL,
    callback_attempts INT NOT NULL DEFAULT 0,
    paid_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_payments_reference (project_id, reference),
    KEY idx_payments_gateway_reference (source, payment_reference),
    KEY idx_payments_owner_created (project_id, owner, created_at),
    KEY idx_payments_status_created (project_id, status, created_at),
    CONSTRAINT fk_payments_project FOREIGN KEY (project_id) REFERENCES projects (id)
);
