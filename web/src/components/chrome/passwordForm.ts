export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 200;

export interface PasswordFields { current: string; next: string; confirm: string }
export type PasswordErrors = Partial<Record<keyof PasswordFields, string>>;

/** Client-side checks before calling the server. An empty result means the form can be sent. */
export function validatePasswordChange({ current, next, confirm }: PasswordFields): PasswordErrors {
  const e: PasswordErrors = {};
  if (!current) e.current = 'Enter your current password.';
  if (next.length < MIN_PASSWORD) e.next = `Use at least ${MIN_PASSWORD} characters.`;
  else if (next.length > MAX_PASSWORD) e.next = `Use at most ${MAX_PASSWORD} characters.`;
  else if (next === current) e.next = 'Choose a password different from the current one.';
  if (confirm !== next) e.confirm = 'The two new passwords do not match.';
  return e;
}
