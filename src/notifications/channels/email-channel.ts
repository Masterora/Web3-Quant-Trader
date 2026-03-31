import * as net from 'net';
import { getLogger } from '../../utils/logger';
import type { INotificationChannel, NotificationMessage } from '../notification-interface';

/**
 * Simple SMTP email notification channel using Node.js built-in net module.
 *
 * Designed for internal SMTP relays that don't require TLS or authentication.
 * Only used for daily/weekly reports, not real-time alerts.
 *
 * Required env vars: SMTP_HOST, SMTP_FROM, SMTP_TO
 * Optional env vars: SMTP_PORT (default 25)
 */
export class EmailChannel implements INotificationChannel {
  readonly name = 'email';
  private logger = getLogger();

  private get host(): string { return process.env.SMTP_HOST || ''; }
  private get port(): number { return parseInt(process.env.SMTP_PORT || '25', 10); }
  private get from(): string { return process.env.SMTP_FROM || ''; }
  private get to(): string { return process.env.SMTP_TO || ''; }

  isConfigured(): boolean {
    return Boolean(this.host && this.from && this.to);
  }

  async send(message: NotificationMessage): Promise<void> {
    if (!this.isConfigured()) return;

    const subject = message.title;
    const body = message.body;
    const date = new Date().toUTCString();

    const emailData = [
      `From: ${this.from}`,
      `To: ${this.to}`,
      `Subject: ${subject}`,
      `Date: ${date}`,
      `MIME-Version: 1.0`,
      `Content-Type: text/plain; charset=utf-8`,
      '',
      body,
    ].join('\r\n');

    try {
      await this.sendSmtp(emailData);
    } catch (err) {
      this.logger.error(`Email send failed: ${err}`);
    }
  }

  private sendSmtp(emailData: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = new net.Socket();
      let step = 0;
      let buffer = '';

      const timeout = setTimeout(() => {
        socket.destroy();
        reject(new Error('SMTP timeout'));
      }, 30000);

      socket.on('data', (data: Buffer) => {
        buffer += data.toString();

        // Process complete lines
        while (buffer.includes('\r\n')) {
          const lineEnd = buffer.indexOf('\r\n');
          const line = buffer.substring(0, lineEnd);
          buffer = buffer.substring(lineEnd + 2);

          // Check for multi-line response continuation (e.g. "250-")
          if (line.length >= 4 && line[3] === '-') {
            continue; // wait for final line of multi-line response
          }

          const code = parseInt(line.substring(0, 3), 10);

          try {
            this.handleSmtpStep(socket, step, code, emailData);
            step++;
          } catch (err) {
            clearTimeout(timeout);
            socket.destroy();
            reject(err);
            return;
          }

          // After QUIT step (step becomes 6 after QUIT response)
          if (step > 5) {
            clearTimeout(timeout);
            socket.end();
            resolve();
            return;
          }
        }
      });

      socket.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });

      socket.on('close', () => {
        clearTimeout(timeout);
      });

      socket.connect(this.port, this.host);
    });
  }

  private handleSmtpStep(socket: net.Socket, step: number, code: number, emailData: string): void {
    switch (step) {
      case 0: // Server greeting
        if (code !== 220) throw new Error(`SMTP greeting failed: ${code}`);
        socket.write(`EHLO localhost\r\n`);
        break;
      case 1: // EHLO response
        if (code !== 250) throw new Error(`SMTP EHLO failed: ${code}`);
        socket.write(`MAIL FROM:<${this.from}>\r\n`);
        break;
      case 2: // MAIL FROM response
        if (code !== 250) throw new Error(`SMTP MAIL FROM failed: ${code}`);
        socket.write(`RCPT TO:<${this.to}>\r\n`);
        break;
      case 3: // RCPT TO response
        if (code !== 250) throw new Error(`SMTP RCPT TO failed: ${code}`);
        socket.write(`DATA\r\n`);
        break;
      case 4: // DATA response
        if (code !== 354) throw new Error(`SMTP DATA failed: ${code}`);
        socket.write(`${emailData}\r\n.\r\n`);
        break;
      case 5: // End of data response
        if (code !== 250) throw new Error(`SMTP send failed: ${code}`);
        socket.write(`QUIT\r\n`);
        break;
    }
  }
}
