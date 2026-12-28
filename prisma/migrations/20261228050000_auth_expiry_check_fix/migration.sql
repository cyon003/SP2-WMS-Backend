DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'auth_sessions'
          AND column_name = 'access_expires_at'
    ) THEN
        ALTER TABLE "auth_sessions" DROP CONSTRAINT IF EXISTS "auth_sessions_expiry_order_check";
        ALTER TABLE "auth_sessions"
            ADD CONSTRAINT "auth_sessions_expiry_order_check"
            CHECK ("access_expires_at" <= "expires_at");
    END IF;
END $$;
