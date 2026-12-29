DO $$
BEGIN
    IF to_regclass('public.auth_sessions') IS NULL THEN
        CREATE TABLE "auth_sessions" (
            "session_id" SERIAL NOT NULL,
            "user_id" INTEGER NOT NULL,
            "access_token_hash" CHAR(64) NOT NULL,
            "access_expires_at" TIMESTAMP(3) NOT NULL,
            "expires_at" TIMESTAMP(3) NOT NULL,
            "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "last_used_at" TIMESTAMP(3),
            "revoked_at" TIMESTAMP(3),

            CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("session_id")
        );

        CREATE UNIQUE INDEX "auth_sessions_access_token_hash_key" ON "auth_sessions"("access_token_hash");
        CREATE INDEX "auth_sessions_user_id_revoked_at_idx" ON "auth_sessions"("user_id", "revoked_at");
        CREATE INDEX "auth_sessions_expires_at_idx" ON "auth_sessions"("expires_at");

        ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "Users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

        ALTER TABLE "auth_sessions"
            ADD CONSTRAINT "auth_sessions_expiry_order_check"
            CHECK ("access_expires_at" <= "expires_at" AND "expires_at" > "created_at");
    END IF;

    IF to_regclass('public.refresh_credentials') IS NULL THEN
        CREATE TABLE "refresh_credentials" (
            "refresh_credential_id" SERIAL NOT NULL,
            "session_id" INTEGER NOT NULL,
            "token_hash" CHAR(64) NOT NULL,
            "expires_at" TIMESTAMP(3) NOT NULL,
            "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "consumed_at" TIMESTAMP(3),

            CONSTRAINT "refresh_credentials_pkey" PRIMARY KEY ("refresh_credential_id")
        );

        CREATE UNIQUE INDEX "refresh_credentials_token_hash_key" ON "refresh_credentials"("token_hash");
        CREATE INDEX "refresh_credentials_session_id_idx" ON "refresh_credentials"("session_id");
        CREATE INDEX "refresh_credentials_expires_at_idx" ON "refresh_credentials"("expires_at");

        ALTER TABLE "refresh_credentials" ADD CONSTRAINT "refresh_credentials_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "auth_sessions"("session_id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF to_regclass('public.auth_rate_limits') IS NULL THEN
        CREATE TABLE "auth_rate_limits" (
            "rate_limit_id" SERIAL NOT NULL,
            "scope" VARCHAR(16) NOT NULL,
            "subject_hash" CHAR(64) NOT NULL,
            "failed_attempts" INTEGER NOT NULL DEFAULT 0,
            "window_started_at" TIMESTAMP(3) NOT NULL,
            "locked_until" TIMESTAMP(3),
            "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

            CONSTRAINT "auth_rate_limits_pkey" PRIMARY KEY ("rate_limit_id")
        );

        CREATE INDEX "auth_rate_limits_locked_until_idx" ON "auth_rate_limits"("locked_until");
        CREATE UNIQUE INDEX "auth_rate_limits_scope_subject_hash_key" ON "auth_rate_limits"("scope", "subject_hash");

        ALTER TABLE "auth_rate_limits"
            ADD CONSTRAINT "auth_rate_limits_scope_check"
            CHECK ("scope" IN ('ACCOUNT', 'IP')),
            ADD CONSTRAINT "auth_rate_limits_attempts_nonnegative_check"
            CHECK ("failed_attempts" >= 0);
    END IF;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "User_Product_Owners" (
    "user_id" INTEGER NOT NULL,
    "owner_id" INTEGER NOT NULL,

    CONSTRAINT "User_Product_Owners_pkey" PRIMARY KEY ("user_id","owner_id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "User_Product_Owners_owner_id_idx" ON "User_Product_Owners"("owner_id");

-- AddForeignKey
ALTER TABLE "User_Product_Owners" DROP CONSTRAINT IF EXISTS "User_Product_Owners_user_id_fkey";
ALTER TABLE "User_Product_Owners" ADD CONSTRAINT "User_Product_Owners_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "Users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User_Product_Owners" DROP CONSTRAINT IF EXISTS "User_Product_Owners_owner_id_fkey";
ALTER TABLE "User_Product_Owners" ADD CONSTRAINT "User_Product_Owners_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "Product_Owners"("owner_id") ON DELETE CASCADE ON UPDATE CASCADE;
