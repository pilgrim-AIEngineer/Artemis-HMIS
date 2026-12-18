CREATE TABLE "lab_order" (
	"id" uuid PRIMARY KEY NOT NULL,
	"facility_id" uuid NOT NULL,
	"number" text NOT NULL,
	"seq" integer NOT NULL,
	"encounter_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"cancel_reason" text,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"updated_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	CONSTRAINT "lab_order_seq" CHECK ("lab_order"."seq" > 0),
	CONSTRAINT "lab_order_status" CHECK ("lab_order"."status" in ('active', 'cancelled')),
	CONSTRAINT "lab_order_cancel_fields" CHECK (("lab_order"."status" = 'cancelled') = ("lab_order"."cancelled_at" is not null and "lab_order"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "lab_order_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"facility_id" uuid NOT NULL,
	"lab_order_id" uuid NOT NULL,
	"clinical_order_id" uuid NOT NULL,
	"lab_test_id" uuid NOT NULL,
	"lab_sample_id" uuid NOT NULL,
	"state" text DEFAULT 'collected' NOT NULL,
	"collect_basis" text NOT NULL,
	"override_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"updated_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	CONSTRAINT "lab_order_item_state" CHECK ("lab_order_item"."state" in ('collected', 'recollect')),
	CONSTRAINT "lab_order_item_basis" CHECK ("lab_order_item"."collect_basis" in ('paid', 'emergency', 'override')),
	CONSTRAINT "lab_order_item_override" CHECK (("lab_order_item"."collect_basis" = 'override') = ("lab_order_item"."override_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "lab_sample" (
	"id" uuid PRIMARY KEY NOT NULL,
	"facility_id" uuid NOT NULL,
	"lab_order_id" uuid NOT NULL,
	"letter" text NOT NULL,
	"container" text,
	"sample_type" text,
	"state" text DEFAULT 'collected' NOT NULL,
	"collected_at" timestamp with time zone NOT NULL,
	"collected_by" uuid NOT NULL,
	"replaces_sample_id" uuid,
	"reject_reason" text,
	"reject_note" text,
	"rejected_by" uuid,
	"rejected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"updated_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	CONSTRAINT "lab_sample_letter" CHECK ("lab_sample"."letter" ~ '^A?[A-Z]$'),
	CONSTRAINT "lab_sample_state" CHECK ("lab_sample"."state" in ('collected', 'rejected')),
	CONSTRAINT "lab_sample_reject_reason" CHECK ("lab_sample"."reject_reason" is null or "lab_sample"."reject_reason" in ('haemolysed', 'clotted', 'insufficient', 'wrong_container', 'unlabelled', 'marked_by_mistake', 'other')),
	CONSTRAINT "lab_sample_rejected_fields" CHECK (("lab_sample"."state" = 'rejected') = ("lab_sample"."reject_reason" is not null and "lab_sample"."rejected_at" is not null and "lab_sample"."rejected_by" is not null))
);
--> statement-breakpoint
ALTER TABLE "lab_order" ADD CONSTRAINT "lab_order_facility_id_facility_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facility"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_order" ADD CONSTRAINT "lab_order_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_order" ADD CONSTRAINT "lab_order_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_order_item" ADD CONSTRAINT "lab_order_item_facility_id_facility_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facility"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_order_item" ADD CONSTRAINT "lab_order_item_lab_order_id_lab_order_id_fk" FOREIGN KEY ("lab_order_id") REFERENCES "public"."lab_order"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_order_item" ADD CONSTRAINT "lab_order_item_clinical_order_id_clinical_order_id_fk" FOREIGN KEY ("clinical_order_id") REFERENCES "public"."clinical_order"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_order_item" ADD CONSTRAINT "lab_order_item_lab_test_id_lab_test_id_fk" FOREIGN KEY ("lab_test_id") REFERENCES "public"."lab_test"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_order_item" ADD CONSTRAINT "lab_order_item_lab_sample_id_lab_sample_id_fk" FOREIGN KEY ("lab_sample_id") REFERENCES "public"."lab_sample"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_sample" ADD CONSTRAINT "lab_sample_facility_id_facility_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facility"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_sample" ADD CONSTRAINT "lab_sample_lab_order_id_lab_order_id_fk" FOREIGN KEY ("lab_order_id") REFERENCES "public"."lab_order"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_sample" ADD CONSTRAINT "lab_sample_collected_by_app_user_id_fk" FOREIGN KEY ("collected_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_sample" ADD CONSTRAINT "lab_sample_replaces_sample_id_lab_sample_id_fk" FOREIGN KEY ("replaces_sample_id") REFERENCES "public"."lab_sample"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_sample" ADD CONSTRAINT "lab_sample_rejected_by_app_user_id_fk" FOREIGN KEY ("rejected_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lab_order_number_key" ON "lab_order" USING btree ("facility_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "lab_order_encounter_key" ON "lab_order" USING btree ("encounter_id") WHERE "lab_order"."status" = 'active';--> statement-breakpoint
CREATE INDEX "lab_order_patient_idx" ON "lab_order" USING btree ("patient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lab_order_item_test_key" ON "lab_order_item" USING btree ("clinical_order_id","lab_test_id");--> statement-breakpoint
CREATE INDEX "lab_order_item_order_idx" ON "lab_order_item" USING btree ("lab_order_id");--> statement-breakpoint
CREATE INDEX "lab_order_item_sample_idx" ON "lab_order_item" USING btree ("lab_sample_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lab_sample_letter_key" ON "lab_sample" USING btree ("lab_order_id","letter");--> statement-breakpoint
CREATE INDEX "lab_sample_collected_idx" ON "lab_sample" USING btree ("facility_id","collected_at");