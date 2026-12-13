/*
 * If the recovery script decides "shared login" by username instead of by
 * isAdmin, a regular user who took the ADMIN_USER name receives the
 * qBittorrent and Prowlarr password with no error anywhere; if it writes the
 * chosen row's username as the tools' login, a renamed administrator silently
 * desyncs QBITTORRENT_USER/INDEXER_USER in .env. A loose choice parser would
 * reset the wrong row, and a list that printed more than four fields could
 * leak a password hash to the terminal.
 */
import { resolveAdminUsername } from './admin-username';
import {
  decideSharedLogin,
  formatUserList,
  parseUserChoice,
} from './reset-target';

describe('decideSharedLogin', () => {
  const env = { ADMIN_USER: 'operator' };

  it('refuses the shared login for a non-admin row that holds the ADMIN_USER name', () => {
    const row = {
      username: 'operator',
      name: 'Mallory',
      isAdmin: false,
      isEnabled: true,
    };
    expect(decideSharedLogin(row, resolveAdminUsername(env))).toEqual({
      shared: false,
    });
  });

  it('grants the shared login to a renamed administrator under the ADMIN_USER login name', () => {
    const row = {
      username: 'juan',
      name: 'Juan',
      isAdmin: true,
      isEnabled: true,
    };
    expect(decideSharedLogin(row, resolveAdminUsername(env))).toEqual({
      shared: true,
      loginName: 'operator',
    });
  });

  it('falls back to the admin login name when ADMIN_USER is unset or empty', () => {
    const row = {
      username: 'juan',
      name: 'Juan',
      isAdmin: true,
      isEnabled: true,
    };
    expect(decideSharedLogin(row, resolveAdminUsername({}))).toEqual({
      shared: true,
      loginName: 'admin',
    });
    expect(resolveAdminUsername({ ADMIN_USER: '' })).toBe('admin');
  });
});

describe('parseUserChoice', () => {
  it.each(['', '0', 'abc', '1.5', '4', '-1', '1e0', '   '])(
    'rejects %p out of 3 rows',
    (answer) => {
      expect(parseUserChoice(answer, 3)).toBeNull();
    },
  );

  it('accepts a 1-based number and returns the 0-based index', () => {
    expect(parseUserChoice('1', 3)).toBe(0);
    expect(parseUserChoice(' 2 ', 3)).toBe(1);
    expect(parseUserChoice('3', 3)).toBe(2);
  });

  it('rejects every answer when there are no rows', () => {
    expect(parseUserChoice('1', 0)).toBeNull();
  });
});

describe('formatUserList', () => {
  it('numbers rows from 1 and marks admin and disabled rows', () => {
    const lines = formatUserList([
      { username: 'juan', name: 'Juan', isAdmin: true, isEnabled: true },
      {
        username: 'mallory',
        name: 'Mallory',
        isAdmin: false,
        isEnabled: false,
      },
      { username: 'bob', name: 'Bob', isAdmin: false, isEnabled: true },
    ]);
    expect(lines).toEqual([
      '1) juan — Juan [admin]',
      '2) mallory — Mallory [deshabilitado]',
      '3) bob — Bob',
    ]);
  });

  it('never prints a field outside the four it lists', () => {
    const row = {
      id: 'user-id-42',
      username: 'juan',
      name: 'Juan',
      isAdmin: true,
      isEnabled: true,
      password: '$2b$10$secrethashvalue',
    };
    const [line] = formatUserList([row]);
    expect(line).not.toContain(row.password);
    expect(line).not.toContain(row.id);
  });
});
