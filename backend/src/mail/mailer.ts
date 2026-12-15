import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { createTransport } from 'nodemailer';

import type { Config } from '../config/env.ts';

export type Message = { subject: string; text: string; /** Where an answer goes, if not to us. */ replyTo?: string };

export type Mailer = { send: (to: string, message: Message) => Promise<void> };

export function smtpMailer(url: string, from: string, requireTLS: boolean): Mailer {
  const transport = createTransport({ url, requireTLS, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 });
  return {
    async send(to, { subject, text, replyTo }) {
      try {
        // As an object, so an unusual address can never be read as a list of several.
        await transport.sendMail({ from, to: { name: '', address: to }, subject, text, ...(replyTo && { replyTo: { name: '', address: replyTo } }) });
      } catch (error) {
        // Mail servers quote the recipient in their replies, so pass on only the codes.
        const { code, responseCode } = error as { code?: string; responseCode?: number };
        throw new Error(`The mail server refused or failed (${[code, responseCode].filter(Boolean).join(' ') || 'no code'}).`);
      }
    },
  };
}

/** Development without a mail server: each message becomes a text file, so links can be opened by hand. */
export function outboxMailer(folder: string): Mailer {
  let count = 0;
  return {
    async send(to, { subject, text }) {
      await mkdir(folder, { recursive: true });
      const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${++count}.txt`;
      await writeFile(path.join(folder, name), `To: ${to}\nSubject: ${subject}\n\n${text}\n`);
    },
  };
}

/** SMTP when it is configured. Production cannot start without it (see config/env.ts). */
export function createMailer({ mail, production }: Pick<Config, 'mail' | 'production'>): Mailer {
  return mail.smtpUrl ? smtpMailer(mail.smtpUrl, mail.from, production) : outboxMailer(path.resolve('.outbox'));
}
