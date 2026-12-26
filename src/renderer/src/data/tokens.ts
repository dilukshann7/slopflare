import type { Resource, Row } from '../lib/resource.ts';

const OUT = 'Everything that uses this token is locked out at once. This cannot be undone.';

/** Tokens that belong to the account. pages/token-list.tsx adds which one this app uses, and a form for new ones. */
export const tokens: Resource = {
  id: 'tokens', title: 'Tokens of this account', noun: 'token', about: 'A token of the account keeps working when the person who made it leaves. It suits servers and other services.', path: 'tokens', perPage: 50, query: { include_expired: true }, key: 'id', name: 'name', needs: 'Account API Tokens', opens: true,
  columns: [{ label: 'Name', path: 'name' }, { label: 'Status', path: 'status', as: 'badge', labels: { disabled: 'Off' } }, { label: 'May do', path: 'policies.*.permission_groups.*.name', as: 'list' }, { label: 'Last used', path: 'last_used_on', as: 'date' }, { label: 'Ends', path: 'expires_on', as: 'date', expires: true }],
  // A policy can also take something away, and that is nothing a token may do.
  tidy: (token) => { token.may = [...new Set((token.policies ?? []).filter((p: Row) => p.effect === 'allow').flatMap((p: Row) => (p.permission_groups ?? []).map((g: Row) => g.name)))]; },
  remove: { warning: OUT, typed: true },
};

/** Tokens of the person who uses this app. They are not below an account, so they are no part of SECTIONS. */
export const ownTokens: Resource = {
  ...tokens, id: 'own', title: 'Your own tokens', about: 'A token of your own can do what you can do, in every account that you can open. It suits scripts and tools on your computer.', path: '/user/tokens', needs: 'API Tokens',
};
