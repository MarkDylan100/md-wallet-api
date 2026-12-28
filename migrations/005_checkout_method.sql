-- The method a checkout was opened for when its fee is passed on to the payer (the fee depends
-- on it, so the checkout offers only that method). NULL: every method, fee absorbed.
ALTER TABLE payments
    ADD COLUMN checkout_method VARCHAR(30) NULL AFTER payment_method;
