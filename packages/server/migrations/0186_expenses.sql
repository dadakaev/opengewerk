-- A register of what the business paid (#override, menu "Ausgaben"): material,
-- tools, fuel, office and the rest, written by hand in the office.
--
-- It stands beside the journal and does not post a booking of its own; the
-- booking of an expense arrives with the accounting milestone. Until then the
-- register is the record the office keeps, and the export carries it out.
--
-- `net_cents` is stored and not computed: the entry says what was paid gross
-- and at which rate, and the net follows from both at the moment it is
-- written, so a later change of a rate cannot move an old receipt.

CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"spent_on" date NOT NULL,
	"payee" text NOT NULL,
	"purpose" text NOT NULL,
	"category" text DEFAULT 'material' NOT NULL,
	"net_cents" integer NOT NULL,
	"vat_rate" integer DEFAULT 20 NOT NULL,
	"gross_cents" integer NOT NULL,
	"payment_method" text DEFAULT 'bank' NOT NULL,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "expenses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expenses_day_idx" ON "expenses" USING btree ("tenant_id","spent_on");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "expenses" AS PERMISSIVE FOR ALL TO "opengewerk_app" USING ("expenses"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("expenses"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE "expenses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "expenses" TO "opengewerk_app";--> statement-breakpoint
