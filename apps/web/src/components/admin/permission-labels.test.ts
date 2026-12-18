import { PERMISSIONS } from '@hmis/shared';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';

/** The roles screen shows each permission in plain words; a new key must come with its label. */
describe('permission labels', () => {
  const key = (p: string) => p.replace(/\./g, '_');
  for (const [lang, messages] of [
    ['en', en],
    ['hi', hi],
  ] as const) {
    it(`every permission has a ${lang} label, and no label is left over`, () => {
      const labels = messages.admin.roles.perm as Record<string, string>;
      expect(PERMISSIONS.filter((p) => !labels[key(p)]?.trim())).toEqual([]);
      const keys = new Set(PERMISSIONS.map(key));
      expect(Object.keys(labels).filter((k) => !keys.has(k))).toEqual([]);
    });
  }
});
