import { createTRPCClient, httpBatchLink } from '@trpc/client';
import { NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import superjson from 'superjson';
import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import hi from '../../messages/hi.json';
import type { AppRouter } from '@/server/trpc/root';
import { useErrorText } from './use-error-text';

/** The error the browser gets when `/api/trpc` behaves like `fetch`. */
async function errorFrom(fetch: () => Promise<Response>): Promise<unknown> {
  const client = createTRPCClient<AppRouter>({
    links: [httpBatchLink({ url: 'http://hmis.test/api/trpc', transformer: superjson, fetch })],
  });
  return client.auth.lock.mutate().then(
    () => expect.unreachable('the call should fail'),
    (e: unknown) => e,
  );
}

function shown(err: unknown, locale: 'en' | 'hi' = 'en'): string {
  let text = '';
  const Probe = () => {
    text = useErrorText()(err);
    return null;
  };
  const App = () =>
    NextIntlClientProvider({
      locale,
      messages: locale === 'en' ? en : hi,
      timeZone: 'Asia/Kolkata',
      children: createElement(Probe),
    });
  renderToStaticMarkup(createElement(App));
  return text;
}

const reply = (body: unknown, status: number) => () =>
  Promise.resolve(Response.json(body, { status }));

describe('useErrorText: the answer of the server never arrived (#28)', () => {
  const cases: Record<string, () => Promise<Response>> = {
    'network off': () => Promise.reject(new TypeError('Failed to fetch')),
    'proxy up, app down': () =>
      Promise.resolve(new Response('<html>Bad gateway</html>', { status: 502 })),
    'connection cut while the reply was read': () =>
      Promise.resolve(
        new Response(new ReadableStream({ start: (c) => c.error(new TypeError('network error')) })),
      ),
  };
  it.each(Object.entries(cases))('%s', async (_, fetch) => {
    const err = await errorFrom(fetch);
    expect(shown(err)).toBe(en.errors.offline);
    expect(shown(err, 'hi')).toBe(hi.errors.offline);
  });
});

describe('useErrorText: the server answered', () => {
  it('shows its own reason for a refusal', async () => {
    const error = superjson.serialize({
      message: 'errors.admin.usernameTaken',
      code: -32009,
      data: { code: 'CONFLICT', httpStatus: 409 },
    });
    expect(shown(await errorFrom(reply([{ error }], 409)))).toBe(en.errors.admin.usernameTaken);
  });

  it('does not blame the network for a request it rejected before tRPC', async () => {
    const error = { message: 'errors.auth.csrf', data: { code: 'FORBIDDEN', httpStatus: 403 } };
    expect(shown(await errorFrom(reply({ error }, 403)))).toBe(en.errors.internal);
  });
});
