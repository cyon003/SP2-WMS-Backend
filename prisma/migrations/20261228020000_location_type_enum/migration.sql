DO $preflight$
DECLARE unknown_values TEXT;
BEGIN
    SELECT string_agg(DISTINCT location_type, ', ' ORDER BY location_type)
      INTO unknown_values
      FROM "STORAGE_LOCATIONS"
     WHERE location_type NOT IN ('STORAGE', 'STAGING', 'QUARANTINE');

    IF unknown_values IS NOT NULL THEN
        RAISE EXCEPTION 'Cannot convert STORAGE_LOCATIONS.location_type: unknown values found'
            USING DETAIL = unknown_values,
                  HINT = 'Reconcile each listed location value explicitly, then retry this migration.';
    END IF;
END
$preflight$;

CREATE TYPE "location_type" AS ENUM ('STORAGE', 'STAGING', 'QUARANTINE');

ALTER TABLE "STORAGE_LOCATIONS"
    ALTER COLUMN "location_type" TYPE "location_type"
    USING "location_type"::"location_type";
