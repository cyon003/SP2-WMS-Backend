-- RenameTable (preserve existing User table in place)
ALTER TABLE "User" RENAME TO "Users";

-- RenameColumns (preserve existing data columns in place)
ALTER TABLE "Users" RENAME COLUMN "name" TO "full_name";
ALTER TABLE "Users" RENAME COLUMN "createdAt" TO "created_at";

-- RenameIndex (preserve existing unique email index in place)
ALTER INDEX "User_email_key" RENAME TO "Users_email_key";

-- AlterTable (convert UUID primary key to SERIAL integer PK and align columns with ERD)
ALTER TABLE "Users"
    DROP CONSTRAINT "User_pkey",
    DROP COLUMN "id",
    DROP COLUMN "role",
    DROP COLUMN "updatedAt",
    ADD COLUMN "user_id" SERIAL NOT NULL,
    ALTER COLUMN "full_name" SET DATA TYPE VARCHAR(150),
    ALTER COLUMN "email" SET DATA TYPE VARCHAR(255),
    ADD COLUMN "password_hash" VARCHAR NOT NULL,
    ADD COLUMN "pin_hash" VARCHAR,
    ADD COLUMN "status" VARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
    ADD COLUMN "two_factor_enabled" BOOLEAN NOT NULL DEFAULT false,
    ADD CONSTRAINT "Users_pkey" PRIMARY KEY ("user_id");

-- CreateTable
CREATE TABLE "Roles" (
    "role_id" SERIAL NOT NULL,
    "role_name" VARCHAR NOT NULL,
    "description" TEXT,

    CONSTRAINT "Roles_pkey" PRIMARY KEY ("role_id")
);

-- CreateTable
CREATE TABLE "Permissions" (
    "permission_id" SERIAL NOT NULL,
    "permission_name" VARCHAR NOT NULL,
    "description" TEXT,

    CONSTRAINT "Permissions_pkey" PRIMARY KEY ("permission_id")
);

-- CreateTable
CREATE TABLE "User_Roles" (
    "user_id" INTEGER NOT NULL,
    "role_id" INTEGER NOT NULL,

    CONSTRAINT "User_Roles_pkey" PRIMARY KEY ("user_id","role_id")
);

-- CreateTable
CREATE TABLE "Role_Permissions" (
    "role_id" INTEGER NOT NULL,
    "permission_id" INTEGER NOT NULL,

    CONSTRAINT "Role_Permissions_pkey" PRIMARY KEY ("role_id","permission_id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "log_id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "action_type" VARCHAR(50) NOT NULL,
    "table_name" VARCHAR(100) NOT NULL,
    "record_id" INTEGER NOT NULL,
    "old_values" JSON,
    "new_values" JSON,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("log_id")
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "approval_id" SERIAL NOT NULL,
    "requested_by" INTEGER NOT NULL,
    "approved_by" INTEGER,
    "request_type" VARCHAR(50) NOT NULL,
    "reference_id" INTEGER NOT NULL,
    "reason" TEXT,
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_at" TIMESTAMP(3),

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("approval_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Roles_role_name_key" ON "Roles"("role_name");

-- CreateIndex
CREATE UNIQUE INDEX "Permissions_permission_name_key" ON "Permissions"("permission_name");

-- CreateIndex
CREATE INDEX "User_Roles_role_id_idx" ON "User_Roles"("role_id");

-- CreateIndex
CREATE INDEX "Role_Permissions_permission_id_idx" ON "Role_Permissions"("permission_id");

-- CreateIndex
CREATE INDEX "audit_logs_user_id_idx" ON "audit_logs"("user_id");

-- CreateIndex
CREATE INDEX "audit_logs_table_name_record_id_idx" ON "audit_logs"("table_name", "record_id");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");

-- CreateIndex
CREATE INDEX "approval_requests_requested_by_idx" ON "approval_requests"("requested_by");

-- CreateIndex
CREATE INDEX "approval_requests_approved_by_idx" ON "approval_requests"("approved_by");

-- CreateIndex
CREATE INDEX "approval_requests_request_type_reference_id_idx" ON "approval_requests"("request_type", "reference_id");

-- CreateIndex
CREATE INDEX "approval_requests_status_idx" ON "approval_requests"("status");

-- AddForeignKey
ALTER TABLE "User_Roles" ADD CONSTRAINT "User_Roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "Users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User_Roles" ADD CONSTRAINT "User_Roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "Roles"("role_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Role_Permissions" ADD CONSTRAINT "Role_Permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "Roles"("role_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Role_Permissions" ADD CONSTRAINT "Role_Permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "Permissions"("permission_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "Users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
