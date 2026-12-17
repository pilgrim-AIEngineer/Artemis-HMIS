CREATE TABLE "lab_panel" (
	"id" uuid PRIMARY KEY NOT NULL,
	"facility_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"service_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"cancel_reason" text,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"updated_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	CONSTRAINT "lab_panel_code_format" CHECK ("lab_panel"."code" ~ '^[A-Z][A-Z0-9-]{0,15}$'),
	CONSTRAINT "lab_panel_status" CHECK ("lab_panel"."status" in ('active', 'cancelled')),
	CONSTRAINT "lab_panel_cancel_fields" CHECK (("lab_panel"."status" = 'cancelled') = ("lab_panel"."cancelled_at" is not null and "lab_panel"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "lab_panel_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"facility_id" uuid NOT NULL,
	"panel_id" uuid NOT NULL,
	"lab_test_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"cancel_reason" text,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"updated_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	CONSTRAINT "lab_panel_item_status" CHECK ("lab_panel_item"."status" in ('active', 'cancelled')),
	CONSTRAINT "lab_panel_item_cancel_fields" CHECK (("lab_panel_item"."status" = 'cancelled') = ("lab_panel_item"."cancelled_at" is not null and "lab_panel_item"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "lab_parameter" (
	"id" uuid PRIMARY KEY NOT NULL,
	"facility_id" uuid NOT NULL,
	"lab_test_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"section" text,
	"unit" text,
	"result_type" text DEFAULT 'numeric' NOT NULL,
	"decimals" smallint,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"formula" text,
	"delta_percent" smallint,
	"machine_code" text,
	"status" text DEFAULT 'active' NOT NULL,
	"cancel_reason" text,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"updated_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	CONSTRAINT "lab_parameter_code_format" CHECK ("lab_parameter"."code" ~ '^[A-Z][A-Z0-9_]{0,15}$'),
	CONSTRAINT "lab_parameter_result_type" CHECK ("lab_parameter"."result_type" in ('numeric', 'text', 'option', 'culture', 'formula')),
	CONSTRAINT "lab_parameter_decimals" CHECK ("lab_parameter"."decimals" is null or "lab_parameter"."decimals" between 0 and 4),
	CONSTRAINT "lab_parameter_options_array" CHECK (jsonb_typeof("lab_parameter"."options") = 'array'),
	CONSTRAINT "lab_parameter_formula" CHECK (("lab_parameter"."result_type" = 'formula') = ("lab_parameter"."formula" is not null)),
	CONSTRAINT "lab_parameter_delta" CHECK ("lab_parameter"."delta_percent" is null or "lab_parameter"."delta_percent" between 1 and 1000),
	CONSTRAINT "lab_parameter_status" CHECK ("lab_parameter"."status" in ('active', 'cancelled')),
	CONSTRAINT "lab_parameter_cancel_fields" CHECK (("lab_parameter"."status" = 'cancelled') = ("lab_parameter"."cancelled_at" is not null and "lab_parameter"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "lab_reference_range" (
	"id" uuid PRIMARY KEY NOT NULL,
	"facility_id" uuid NOT NULL,
	"parameter_id" uuid NOT NULL,
	"sex" text DEFAULT 'any' NOT NULL,
	"age_min_days" integer DEFAULT 0 NOT NULL,
	"age_max_days" integer,
	"trimester" smallint,
	"low" numeric,
	"high" numeric,
	"critical_low" numeric,
	"critical_high" numeric,
	"text_range" text,
	"status" text DEFAULT 'active' NOT NULL,
	"cancel_reason" text,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"updated_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	CONSTRAINT "lab_reference_range_sex" CHECK ("lab_reference_range"."sex" in ('any', 'F', 'M')),
	CONSTRAINT "lab_reference_range_age" CHECK ("lab_reference_range"."age_min_days" >= 0 and ("lab_reference_range"."age_max_days" is null or "lab_reference_range"."age_max_days" > "lab_reference_range"."age_min_days")),
	CONSTRAINT "lab_reference_range_trimester" CHECK ("lab_reference_range"."trimester" is null or "lab_reference_range"."trimester" between 1 and 3),
	CONSTRAINT "lab_reference_range_limits" CHECK (("lab_reference_range"."low" is null or "lab_reference_range"."high" is null or "lab_reference_range"."low" <= "lab_reference_range"."high")
        and ("lab_reference_range"."critical_low" is null or "lab_reference_range"."low" is null or "lab_reference_range"."critical_low" <= "lab_reference_range"."low")
        and ("lab_reference_range"."critical_high" is null or "lab_reference_range"."high" is null or "lab_reference_range"."critical_high" >= "lab_reference_range"."high")),
	CONSTRAINT "lab_reference_range_status" CHECK ("lab_reference_range"."status" in ('active', 'cancelled')),
	CONSTRAINT "lab_reference_range_cancel_fields" CHECK (("lab_reference_range"."status" = 'cancelled') = ("lab_reference_range"."cancelled_at" is not null and "lab_reference_range"."cancel_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "lab_test" ADD COLUMN "checked_by" uuid;--> statement-breakpoint
ALTER TABLE "lab_test" ADD COLUMN "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lab_panel" ADD CONSTRAINT "lab_panel_facility_id_facility_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facility"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_panel" ADD CONSTRAINT "lab_panel_service_id_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_panel_item" ADD CONSTRAINT "lab_panel_item_facility_id_facility_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facility"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_panel_item" ADD CONSTRAINT "lab_panel_item_panel_id_lab_panel_id_fk" FOREIGN KEY ("panel_id") REFERENCES "public"."lab_panel"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_panel_item" ADD CONSTRAINT "lab_panel_item_lab_test_id_lab_test_id_fk" FOREIGN KEY ("lab_test_id") REFERENCES "public"."lab_test"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_parameter" ADD CONSTRAINT "lab_parameter_facility_id_facility_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facility"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_parameter" ADD CONSTRAINT "lab_parameter_lab_test_id_lab_test_id_fk" FOREIGN KEY ("lab_test_id") REFERENCES "public"."lab_test"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_reference_range" ADD CONSTRAINT "lab_reference_range_facility_id_facility_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facility"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_reference_range" ADD CONSTRAINT "lab_reference_range_parameter_id_lab_parameter_id_fk" FOREIGN KEY ("parameter_id") REFERENCES "public"."lab_parameter"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lab_panel_code_key" ON "lab_panel" USING btree ("facility_id",lower("code")) WHERE "lab_panel"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "lab_panel_item_key" ON "lab_panel_item" USING btree ("panel_id","lab_test_id") WHERE "lab_panel_item"."status" = 'active';--> statement-breakpoint
CREATE INDEX "lab_panel_item_test_idx" ON "lab_panel_item" USING btree ("lab_test_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lab_parameter_code_key" ON "lab_parameter" USING btree ("lab_test_id",lower("code")) WHERE "lab_parameter"."status" = 'active';--> statement-breakpoint
CREATE INDEX "lab_parameter_test_idx" ON "lab_parameter" USING btree ("lab_test_id","seq");--> statement-breakpoint
CREATE INDEX "lab_reference_range_parameter_idx" ON "lab_reference_range" USING btree ("parameter_id");--> statement-breakpoint
ALTER TABLE "lab_test" ADD CONSTRAINT "lab_test_checked_by_app_user_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_order" ADD CONSTRAINT "clinical_order_lab_panel_id_lab_panel_id_fk" FOREIGN KEY ("lab_panel_id") REFERENCES "public"."lab_panel"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_test" ADD CONSTRAINT "lab_test_checked" CHECK (("lab_test"."checked_by" is null) = ("lab_test"."checked_at" is null));