# 16 — Pathology lab [Phase 2A]

Feature IDs: LAB-01, LAB-02.

## 1. Masters (LAB-01)

- Tests: code, name, department, sample type and container (EDTA, plain/SST, fluoride, citrate, urine container, swab), method, unit, result type (numeric, text, option list, culture, calculated), decimals, TAT, outsourced flag + partner lab, linked billing service.
- Panels: CBC, LFT, KFT/RFT, lipid, thyroid (T3/T4/TSH), ANC profile (Hb, blood group & Rh, HIV, HBsAg, VDRL/RPR, HCV, urine R/M, RBS/GTT as configured), urine R/M, coagulation, etc. Panels print as grouped sections.
- Reference ranges by sex, age band (days) and pregnancy trimester where relevant (e.g., TSH, Hb), with critical limits.
- Calculated tests via safe formula strings evaluated by a small expression parser (no `eval`): e.g., indices from CBC, LDL (Friedewald) when the lab uses it, eGFR (formula chosen by the pathologist).
- Seed data list in `docs/33`; the pathologist reviews units and ranges before go-live.

## 2. Workflow (LAB-02)

1. Orders arrive from billing (`clinical_order` billed) or from IPD (posted to IPD bill).
2. **Sample collection** screen (`/lab/collect`, permission `lab.sample.collect`; built): worklist of visits from the last 7 days in four groups — to draw again, ready, waiting for payment, done today. One visit's tests are grouped by tube (container + sample type from the test master; a test with neither gets a tube of its own). The tech ticks the tests in one tube and presses **Collected**: the visit gets its lab number (`lab_order`, series `lab_order`, `LB/26-27/000123`) on the first tube, and each tube a letter A, B, C … (then AA–AZ, at most 52). The screen then shows, in large type, what to **write on the tube by hand**: `123-A` (lab number's serial + letter). The collector and time are stored.
   - **Payment gate**: a test is collected after its bill is final and fully paid. Emergency, labour, IPD and daycare visits may be collected before payment. Anyone else can be collected before payment only with a written reason (≥ 3 characters), stored on the order line and shown on the tube.
   - **Rejection** with reason (haemolysed, clotted, insufficient, wrong container, number not written, marked collected by mistake, other + note) → the tube is struck through and its tests come back as "draw again"; the redraw gets the next letter and points to the tube it replaces. Nothing is deleted.
   - **Order sources**: orders from the typed Rx (`clinical_order`, linked to the test or panel of its service) and lab services billed directly at the desk (a lab order is created for each such bill line when the bill is finalised). A panel order expands into its tests; a lab service with no linked test or panel shows a warning to fix the master.
   - **Label printing** (50×25 mm barcode labels) is not built: the pilot hospital has no label printer and writes the number by hand. Add it behind a setting when a printer is bought.
3. **Result entry** worklist by department/test: numeric keypad entry, tab to next; auto flag L/H/critical; delta check vs previous result (configurable % change) shown as warning; text/option templates for urine/smear; culture template (organism, colony count, antibiotic sensitivity table).
4. **Verification** by pathologist/authorised signatory (may be remote over Tailscale, or a scheduled visit): review abnormal/critical first; verify all or per test; comments.
5. **Report release**: PDF with hospital/lab header, test, result, unit, reference range, flags, method, sample collection/report times, verified by (name, qualification, signature). Partial reports allowed (completed tests) with "Pending" list.
6. Delivery: print at lab, WhatsApp PDF (consent), visible to doctor in patient timeline. Critical values → immediate alert to the ordering doctor's queue screen and a call log entry (who was informed, when).
7. Amendments after release create a new version with reason; old version kept; reprint shows "Amended".

## 3. Outsourced tests

Mark sent (partner lab, date, courier), mark received, upload partner report PDF or enter results; billing unaffected.

## 4. Reports

Daily test counts by department, TAT (collection → release) by test, pending samples, rejections, revenue by test (via billing), outsourced pending.

## 5. Later (Phase 3+)

Analyser interfacing (ASTM/HL7 via a small serial/TCP gateway) — keep `integration_event` and test `machine_code` mapping column ready.

## 6. Acceptance

- Reference range selection correct for age/sex/trimester test fixtures.
- Unverified results are never visible on patient-facing prints or WhatsApp.
- Tube labels are unique per visit (`lab_sample` unique on order + letter); collection before payment is refused without a reason except for emergency/labour/IPD/daycare (tests: `packages/db/src/lab-collect.test.ts`, E2E `apps/web/e2e/lab-02-collect.spec.ts`).
- Barcode uniqueness and label printing on the chosen label printer (when one is bought).
