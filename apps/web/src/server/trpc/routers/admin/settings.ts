import { DEFAULT_ROLE_NAMES, readSettings, writeSetting } from '@hmis/db';
import {
  EDITABLE_SETTING_KEYS,
  getSettingDefault,
  isEditableSetting,
  isOwnerOnlySetting,
  settingEditor,
  settingGroup,
  SETTINGS,
  settingKeySchema,
  type SettingKey,
} from '@hmis/shared';
import { TRPCError } from '@trpc/server';
import type { AuthSession } from '../../../auth/session';
import { z, ZodError } from 'zod';
import { appError, protectedProcedure } from '../../init';
import { assertMayChangeSetting, mayChangeOwnerOnlySettings } from './guards';

const settings = protectedProcedure.meta({ permission: 'admin.settings.manage' });

function editableKey(key: SettingKey): SettingKey {
  if (!isEditableSetting(key)) throw appError('FORBIDDEN', 'errors.admin.settingNotEditable');
  return key;
}

/** Stores a validated value; a value the registry schema rejects is a BAD_REQUEST, not a 500. */
async function save(
  ctx: {
    auth: AuthSession;
    tx: <T>(fn: (tx: Parameters<typeof writeSetting>[0]) => Promise<T>) => Promise<T>;
  },
  key: SettingKey,
  value: unknown,
) {
  try {
    return await ctx.tx(async (tx) => {
      await assertMayChangeSetting(tx, ctx.auth, key);
      return writeSetting(tx, ctx.auth.facilityId, key, value);
    });
  } catch (err) {
    if (err instanceof ZodError) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'validation.invalid', cause: err });
    }
    throw err;
  }
}

/**
 * Settings screen (docs/01 §7). Reads the registry and the `setting` table; writes validate with
 * the registry's zod schema, so the UI can never store a value the rest of the system would reject.
 * Every change is audited by the table trigger (who, when, before/after).
 */
export const settingsProcedures = {
  /** Editable settings with their editor description, current value and default. */
  listSettings: settings.query(async ({ ctx }) => {
    const keys = [...EDITABLE_SETTING_KEYS];
    const values = await readSettings(ctx.db(), ctx.auth.facilityId, keys);
    const mayOwnerOnly = await mayChangeOwnerOnlySettings(ctx.db(), ctx.auth);
    const items = keys.map((key) => {
      const value: unknown = values[key];
      const def: unknown = getSettingDefault(key);
      return {
        key,
        group: settingGroup(key),
        editor: settingEditor(key),
        value,
        default: def,
        isDefault: JSON.stringify(value) === JSON.stringify(def),
        /** Owner-only setting this user may see but not change (#98). */
        locked: isOwnerOnlySetting(key) && !mayOwnerOnly,
      };
    });
    // Role display names for the role pickers (`ui.bilingualLabels`, `auth.totpRequiredRoles`).
    return { items, roleNames: DEFAULT_ROLE_NAMES };
  }),

  updateSetting: settings
    .input(z.object({ key: settingKeySchema, value: z.unknown() }))
    .mutation(async ({ ctx, input }) => {
      const key = editableKey(input.key);
      const value = await save(ctx, key, input.value);
      return { key, value: value as unknown };
    }),

  /** "Back to the recommended value": stores the registry default (rows are never deleted). */
  resetSetting: settings
    .input(z.object({ key: settingKeySchema }))
    .mutation(async ({ ctx, input }) => {
      const key = editableKey(input.key);
      const value = await save(ctx, key, SETTINGS[key].default);
      return { key, value: value as unknown };
    }),
};
