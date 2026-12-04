import { useHealth } from '../../hooks/useHealth';
import { emailIsOff } from './status';

const COPY = {
  signup: 'This server does not send email. Messages for you, such as introduction requests, appear in your Outbox after you sign up and nothing reaches your inbox. If you forget your password, the person who runs this server has to help.',
  forgot: 'This server does not send email, so no reset link will arrive in an inbox. If you are locked out, ask the person who runs this server to reset your password.',
  outbox: 'This server does not send email. Everything below stays in this Outbox; nothing was delivered to anyone\'s inbox, including contact details after an introduction.',
} as const;

/** Honest banner shown only when /api/health says outgoing email is not configured. */
export function EmailNotice({ where }: { where: keyof typeof COPY }) {
  const off = emailIsOff(useHealth());
  if (!off) return null;
  return <p className="chrome-banner" role="note"><strong>No email here.</strong> {COPY[where]}</p>;
}
