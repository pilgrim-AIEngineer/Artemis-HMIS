CREATE TABLE "rx_template" (
	"id" uuid PRIMARY KEY NOT NULL,
	"facility_id" uuid NOT NULL,
	"doctor_id" uuid,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"show_on_sheet" boolean DEFAULT false NOT NULL,
	"body" jsonb NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"cancel_reason" text,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"updated_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	CONSTRAINT "rx_template_code_format" CHECK ("rx_template"."code" ~ '^[A-Z][A-Z0-9-]{0,9}$'),
	CONSTRAINT "rx_template_body_object" CHECK (jsonb_typeof("rx_template"."body") = 'object'),
	CONSTRAINT "rx_template_status" CHECK ("rx_template"."status" in ('active', 'cancelled')),
	CONSTRAINT "rx_template_cancel_fields" CHECK (("rx_template"."status" = 'cancelled') = ("rx_template"."cancelled_at" is not null and "rx_template"."cancel_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "rx_template" ADD CONSTRAINT "rx_template_facility_id_facility_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facility"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rx_template" ADD CONSTRAINT "rx_template_doctor_id_doctor_profile_id_fk" FOREIGN KEY ("doctor_id") REFERENCES "public"."doctor_profile"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rx_template_code_key" ON "rx_template" USING btree ("facility_id","code") WHERE "rx_template"."status" = 'active';--> statement-breakpoint
CREATE INDEX "rx_template_doctor_idx" ON "rx_template" USING btree ("facility_id","doctor_id");--> statement-breakpoint
ALTER TABLE "prescription" ADD CONSTRAINT "prescription_rx_template_id_rx_template_id_fk" FOREIGN KEY ("rx_template_id") REFERENCES "public"."rx_template"("id") ON DELETE no action ON UPDATE no action;