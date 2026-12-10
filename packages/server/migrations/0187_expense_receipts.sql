-- Receipt attachment (photo or PDF) for an expense row.
-- Stored in the tenant's content-addressed `files` table and referenced here
-- so each expense can carry its original receipt for preview and export.

ALTER TABLE "expenses" ADD COLUMN "receipt_file_id" uuid;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "receipt_name" text;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_receipt_file_id_files_id_fk" FOREIGN KEY ("receipt_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
