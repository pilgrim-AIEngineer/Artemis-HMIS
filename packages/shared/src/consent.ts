/**
 * DPDP notice and consent at registration (docs/30 §7, D-9, issue #39). Reception reads the short
 * bilingual notice to the patient; consent to processing for treatment is required to register,
 * WhatsApp is a separate opt-in that starts unticked. Each choice is a `patient_consent` row that
 * records which notice text was shown; the latest row of a kind decides, rows are never edited.
 */
import { z } from 'zod';
import { createPatientSchema } from './patients';
import { uuidSchema } from './primitives';

/**
 * Version of the notice text in the `reception.consent.notice*` messages. Bump it whenever that
 * text changes, so every consent row shows which wording the patient heard.
 */
export const CONSENT_NOTICE_VERSION = 'dpdp-2026-12-v1';

export const registrationConsentSchema = z.object({
  /** Processing for registration, treatment, billing and legal records: required. */
  dataProcessing: z.literal(true),
  /** Prescriptions, bills, reports and reminders on WhatsApp: opt-in. */
  whatsapp: z.boolean(),
});
export type RegistrationConsent = z.infer<typeof registrationConsentSchema>;

/** `patients.create` from the registration screen: the patient plus the consent step. */
export const registerWithConsentSchema = z.intersection(
  createPatientSchema,
  z.object({ consent: registrationConsentSchema }),
);
export type RegisterWithConsentInput = z.input<typeof registerWithConsentSchema>;

/** Change the WhatsApp choice from the patient page (grant or withdraw). */
export const setPatientWhatsappConsentSchema = z.object({
  patientId: uuidSchema,
  granted: z.boolean(),
});
