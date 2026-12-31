CREATE TABLE "ward" (
	"id" uuid PRIMARY KEY NOT NULL,
	"facility_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_hi" text,
	"kind" text NOT NULL,
	"floor" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"search_text" text GENERATED ALWAYS AS (hmis_search_text(name, name_hi, floor, null)) STORED,
	"status" text DEFAULT 'active' NOT NULL,
	"cancel_reason" text,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"updated_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	CONSTRAINT "ward_kind" CHECK ("ward"."kind" in ('general', 'private', 'semi_private', 'labour', 'nicu', 'daycare', 'icu', 'ccu')),
	CONSTRAINT "ward_status" CHECK ("ward"."status" in ('active', 'cancelled')),
	CONSTRAINT "ward_cancel_fields" CHECK (("ward"."status" = 'cancelled') = ("ward"."cancelled_at" is not null and "ward"."cancel_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "ward" ADD CONSTRAINT "ward_facility_id_facility_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facility"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ward_name_key" ON "ward" USING btree ("facility_id",lower("name"));--> statement-breakpoint
CREATE INDEX "ward_search_trgm" ON "ward" USING gin ("search_text" gin_trgm_ops);