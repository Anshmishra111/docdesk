'use strict';

// Intentionally mocked auth for reviewer convenience (no passwords or paid identity provider).
// Production replacement: verify a signed HTTP-only session cookie or OIDC/JWT token here.
const USERS = Object.freeze([
  { id: 'asha', name: 'Asha Rao', title: 'Product Lead', initials: 'AR', color: '#1d4ed8' },
  { id: 'ben', name: 'Ben Carter', title: 'Staff Engineer', initials: 'BC', color: '#0f766e' },
  { id: 'chitra', name: 'Chitra Nair', title: 'Product Designer', initials: 'CN', color: '#b45309' },
]);

const USER_MAP = new Map(USERS.map(user => [user.id, user]));

function listUsers() {
  return USERS.map(user => ({ ...user }));
}

function getUser(id) {
  return typeof id === 'string' ? USER_MAP.get(id) || null : null;
}

function isValidUser(id) {
  return typeof id === 'string' && USER_MAP.has(id);
}

function authenticateRequest(req) {
  const raw = req.headers['x-user'];
  const userId = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return getUser(userId);
}

module.exports = {
  USERS,
  listUsers,
  getUser,
  isValidUser,
  authenticateRequest,
};
