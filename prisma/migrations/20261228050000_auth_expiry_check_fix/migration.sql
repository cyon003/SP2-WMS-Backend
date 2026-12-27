ALTER TABLE "auth_sessions" DROP CONSTRAINT "auth_sessions_expiry_order_check";
ALTER TABLE "auth_sessions"
    ADD CONSTRAINT "auth_sessions_expiry_order_check"
    CHECK ("access_expires_at" <= "expires_at");
