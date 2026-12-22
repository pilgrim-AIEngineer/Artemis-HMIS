'use client';

import { TRPCClientError } from '@trpc/client';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';

type Translate = ((key: string, values?: Record<string, string | number>) => string) & {
  has: (key: string) => boolean;
};

/**
 * True when the server's answer never arrived: network off, server down, or the connection cut
 * half-way. A refusal always carries `data` (tRPC) or at least the parsed response (CSRF check).
 * The server may still have done the work, so the text must not say that nothing was saved.
 */
const gotNoAnswer = (err: { data?: unknown; meta?: Record<string, unknown> }) =>
  !err.data && !err.meta?.response;

/**
 * Turns an error (tRPC error with an i18n key + params, or a zod/form message key) into plain
 * text in the current language (docs/05 §1.10: never show codes).
 */
export function useErrorText() {
  const t = useTranslations() as unknown as Translate;
  return useCallback(
    (err: unknown): string => {
      let key: string | undefined;
      let params: Record<string, string | number> | undefined;
      if (err instanceof TRPCClientError) {
        const data = err.data as
          | { params?: Record<string, string | number>; zodIssues?: { message: string }[] }
          | undefined;
        key = gotNoAnswer(err) ? 'errors.offline' : (data?.zodIssues?.[0]?.message ?? err.message);
        params = data?.params;
      } else if (typeof err === 'string') {
        key = err;
      } else if (err instanceof Error) {
        key = err.message;
      }
      if (key && t.has(key)) return t(key, params);
      return t('errors.internal');
    },
    [t],
  );
}

/** Translates a validation message key from a form field error. */
export function useFieldError() {
  const t = useTranslations() as unknown as Translate;
  // Unknown messages (e.g. zod's own "expected number") become the generic "check this value".
  return (message: string | undefined) =>
    message ? (t.has(message) ? t(message) : t('validation.invalid')) : undefined;
}
