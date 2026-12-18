import { describe, expect, it, vi } from 'vitest';
import {
  createMailgunProvider,
  emailTemplate,
  createNoEmailProvider,
  renderDocumentEmail,
  renderEmail,
  sendEmailHandler,
  withCallLog,
  withRedirect,
  withTestBanner,
  type EmailMessage,
} from '.';

describe('renderEmail', () => {
  it('renders each template in both languages, with the link', () => {
    for (const locale of ['es', 'en'] as const) {
      for (const template of emailTemplate.options) {
        const message = renderEmail(template, locale, 'a@example.com', {
          url: 'https://app.test/x?token=t',
          organization: 'Alfa',
          date: '10/12/2026',
          amount: '$11.50',
          rate: '15 %',
          reason: 'AMOUNT_MISMATCH',
        });
        expect(message.subject).not.toBe('');
        // Every placeholder a template uses is filled.
        expect(`${message.subject}${message.text}`).not.toMatch(/\{[a-z]+\}/);
        expect(message.text).toContain('https://app.test/x?token=t');
        expect(message.html).toContain(`lang="${locale}"`);
      }
    }
  });

  it('escapes the link in HTML', () => {
    const message = renderEmail('verifyEmail', 'es', 'a@example.com', {
      url: 'https://app.test/"><script>',
    });
    expect(message.html).not.toContain('<script>');
  });
});

describe('invitation', () => {
  it('names the organization, escaped in HTML', () => {
    const message = renderEmail('invitation', 'es', 'a@example.com', {
      url: 'https://app.test/i',
      organization: 'Alfa & <Beta>',
    });
    expect(message.subject).toBe('Te invitaron a Alfa & <Beta> en Comprobify');
    expect(message.html).toContain('Alfa &amp; &lt;Beta&gt;');
    expect(message.html).not.toContain('<Beta>');
  });
});

describe('Mailgun provider', () => {
  it('posts the message with basic auth to the right region', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const provider = createMailgunProvider({
      apiKey: 'key-1',
      domain: 'mg.example.com',
      region: 'eu',
      from: 'C <no-reply@example.com>',
      fetch,
    });
    await provider.send({ to: 'a@example.com', subject: 's', text: 't', html: 'h' });

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.eu.mailgun.net/v3/mg.example.com/messages');
    expect(init.headers).toEqual({ authorization: `Basic ${btoa('api:key-1')}` });
    expect((init.body as URLSearchParams).get('to')).toBe('a@example.com');
  });

  it('sends a Reply-To only when the message has one', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const provider = createMailgunProvider({
      apiKey: 'k',
      domain: 'd',
      region: 'us',
      from: 'C <no-reply@example.com>',
      fetch,
    });
    await provider.send({ to: 'a@example.com', subject: 's', text: 't', html: 'h' });
    await provider.send({
      to: 'a@example.com',
      subject: 's',
      text: 't',
      html: 'h',
      replyTo: 'ventas@empresa.ec',
    });
    const bodies = fetch.mock.calls.map((call) => (call[1] as RequestInit).body as URLSearchParams);
    expect(bodies[0]!.get('h:Reply-To')).toBeNull();
    expect(bodies[1]!.get('h:Reply-To')).toBe('ventas@empresa.ec');
  });

  it('fails with the status only, so a retry follows', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('secret echo', { status: 500 }));
    const provider = createMailgunProvider({
      apiKey: 'k',
      domain: 'd',
      region: 'us',
      from: 'f',
      fetch,
    });
    await expect(
      provider.send({ to: 'a@example.com', subject: 's', text: 't', html: 'h' }),
    ).rejects.toThrow('Mailgun answered 500');
  });
});

describe('email.send handler', () => {
  it('renders and sends', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    await sendEmailHandler({ send })({
      data: {
        to: 'a@example.com',
        locale: 'en',
        template: 'resetPassword',
        params: { url: 'https://app.test/r' },
      },
    });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'a@example.com' }));
  });
});

describe('the buyer’s copy (FR-DOC-11)', () => {
  it('comes from the issuer via Comprobify, with the attachments as multipart', async () => {
    const message = renderDocumentEmail('maria@example.com', {
      organization: 'Alfa <S.A.>',
      ruc: '1790000000001',
      buyerName: 'María López',
      documentLabel: 'Factura',
      number: '001-001-000000001',
      issueDate: '10/11/2026',
      total: '127.00',
      authorizationNumber: '1011202601179000000100110010010000000011234567813',
      attachments: { ride: 'RIDE 001-001-000000001.pdf', xml: '1011202601.xml' },
      test: false,
    });
    expect(message.subject).toBe('Factura Electrónica N° 001-001-000000001 — Alfa <S.A.>');
    expect(message.html).toContain('Alfa &lt;S.A.&gt;');
    // The old app's layout: greeting, the facts, the attachments, the issuer.
    expect(message.text).toContain('Estimado/a María López,');
    expect(message.text).toContain(
      '  Número de autorización:  1011202601179000000100110010010000000011234567813',
    );
    expect(message.text).toContain(
      '  • RIDE 001-001-000000001.pdf: Representación impresa del comprobante (RIDE)',
    );
    expect(message.text).toContain('RUC: 1790000000001');
    expect(message.text).not.toContain('pruebas');
    const fetch = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const provider = createMailgunProvider({
      apiKey: 'key',
      domain: 'mg.example.com',
      region: 'us',
      from: 'Comprobify <no-reply@comprobify.com>',
      fetch,
    });
    await provider.send({
      ...message,
      attachments: [
        { filename: 'RIDE.pdf', content: Buffer.from('%PDF-'), contentType: 'application/pdf' },
      ],
      variables: { 'document-id': 'doc-1' },
    });
    const [, init] = fetch.mock.calls[0] as [string, RequestInit];
    const body = init.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('from')).toBe('"Alfa <S.A.> via Comprobify" <no-reply@comprobify.com>');
    expect(body.get('v:document-id')).toBe('doc-1');
    expect((body.get('attachment') as File).name).toBe('RIDE.pdf');
  });

  it('sends a document from EMAIL_FROM_DOCUMENTS, and the rest from EMAIL_FROM', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const provider = createMailgunProvider({
      apiKey: 'key',
      domain: 'mg.example.com',
      region: 'us',
      from: 'Comprobify <no-reply@comprobify.com>',
      documentsFrom: 'Comprobify <facturas@comprobify.com>',
      fetch,
    });
    await provider.send({
      ...renderEmail('verifyEmail', 'es', 'a@example.com', { url: 'https://x.test' }),
    });
    await provider.send({
      to: 'b@example.com',
      subject: 's',
      text: 't',
      html: 'h',
      fromName: 'Alfa',
      sender: 'documents',
    });
    const from = (call: number) =>
      new URLSearchParams(
        (fetch.mock.calls[call] as [string, RequestInit])[1].body as URLSearchParams,
      ).get('from');
    expect(from(0)).toBe('Comprobify <no-reply@comprobify.com>');
    expect(from(1)).toBe('"Alfa" <facturas@comprobify.com>');
  });
});

describe('test recipient, banner and off switch (ADR-015)', () => {
  const capture = () => {
    const sent: EmailMessage[] = [];
    return {
      sent,
      provider: {
        send: (message: EmailMessage) => (sent.push(message), Promise.resolve('sent' as const)),
      },
    };
  };

  it('redirects every email to one address, saying who it was for', async () => {
    const { sent, provider } = capture();
    const result = await withRedirect(provider, 'owner@example.com').send(
      renderEmail('verifyEmail', 'es', 'maria@example.com', { url: 'https://x.test' }),
    );
    expect(result).toBe('sent');
    expect(sent[0]).toMatchObject({ to: 'owner@example.com' });
    expect(sent[0]!.subject).toMatch(/^\[REDIRIGIDO\] /);
    expect(sent[0]!.text).toContain('Este correo habría sido enviado a: maria@example.com');
    expect(sent[0]!.html).toContain('maria@example.com');
  });

  it('marks emails of a system that is not production, and sends nothing when off', async () => {
    const { sent, provider } = capture();
    await withTestBanner(provider).send(
      renderEmail('verifyEmail', 'en', 'a@example.com', { url: 'https://x.test' }),
    );
    expect(sent[0]!.text).toMatch(/^STAGING ENVIRONMENT/);
    expect(sent[0]!.subject).toMatch(/^\[STAGING\] /);
    const local = capture();
    await withTestBanner(local.provider, 'local').send(
      renderEmail('verifyEmail', 'es', 'a@example.com', { url: 'https://x.test' }),
    );
    expect(local.sent[0]!.subject).toMatch(/^\[LOCAL\] /);
    expect(local.sent[0]!.text).toMatch(/^ENTORNO LOCAL/);
    await expect(createNoEmailProvider().send(sent[0]!)).resolves.toBe('skipped');
  });
});

describe('the email call log (ADR-060)', () => {
  const message = {
    to: 'buyer@example.com',
    subject: 'Factura 001',
    text: 'Hola',
    html: '<p>Hola</p>',
  };
  const logged = (send: () => Promise<'sent'>) => {
    const lines: { level: string; message: string; fields: Record<string, unknown> }[] = [];
    const logger = {
      info: (m: string, f: Record<string, unknown> = {}) =>
        void lines.push({ level: 'info', message: m, fields: f }),
      warn: (m: string, f: Record<string, unknown> = {}) =>
        void lines.push({ level: 'warn', message: m, fields: f }),
    };
    return { lines, provider: withCallLog({ send }, logger, 'mailgun') };
  };

  it('logs one line per email by kind and outcome, never the address, subject or text', async () => {
    const { lines, provider } = logged(() => Promise.resolve('sent'));
    await provider.send({ ...message, sender: 'documents' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'info',
      message: 'Email: sent',
      fields: { event: 'email.call', operation: 'documents', outcome: 'SENT', host: 'mailgun' },
    });
    expect(JSON.stringify(lines)).not.toMatch(/buyer@example\.com|Factura 001|Hola/);
  });

  it('warns on a failed send and passes the error on, so the job retries', async () => {
    const { lines, provider } = logged(() => Promise.reject(new Error('Mailgun 401')));
    await expect(provider.send(message)).rejects.toThrow('Mailgun 401');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'warn',
      fields: { operation: 'platform', outcome: 'FAILED' },
    });
  });
});
