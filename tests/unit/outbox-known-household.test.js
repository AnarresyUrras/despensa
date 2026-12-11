import {
  beforeEach,
  describe,
  expect,
  test
} from 'vitest';

import {
  rememberKnownHousehold,
  readKnownHousehold,
  forgetKnownHousehold
} from '../../src/services/outbox/knownHousehold.js';

const PROJECT = 'https://fictional.example';
const USER = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';

const household = {
  id: '00000000-0000-4000-8000-000000000003',
  name: 'Fictional household',
  join_code: 'FICTIONAL-INVITE'
};

describe('DB-02: Historical offline membership', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test('restores a previously known household', () => {
    expect(
      rememberKnownHousehold(PROJECT, USER, household)
    ).toBe(true);

    expect(
      readKnownHousehold(PROJECT, USER)
    ).toEqual({
      id: household.id,
      name: household.name,
      join_code: ''
    });
  });

  test('isolates cached household identities by user', () => {
    rememberKnownHousehold(PROJECT, USER, household);

    expect(
      readKnownHousehold(PROJECT, OTHER)
    ).toBeNull();
  });

  test('isolates cached household identities by project', () => {
    rememberKnownHousehold(PROJECT, USER, household);

    expect(
      readKnownHousehold('https://other.example', USER)
    ).toBeNull();
  });

  test('does not store invitation codes or access tokens', () => {
    rememberKnownHousehold(PROJECT, USER, {
      ...household,
      access_token: 'fictional-secret'
    });

    const raw = localStorage.getItem(
      localStorage.key(0)
    );

    expect(raw).not.toContain('FICTIONAL-INVITE');
    expect(raw).not.toContain('fictional-secret');
  });

  test('rejects invalid household identities', () => {
    expect(
      rememberKnownHousehold(PROJECT, USER, {
        ...household,
        id: 'invalid'
      })
    ).toBe(false);
  });

  test('removes a revoked historical membership', () => {
    rememberKnownHousehold(PROJECT, USER, household);

    expect(
      forgetKnownHousehold(PROJECT, USER)
    ).toBe(true);

    expect(
      readKnownHousehold(PROJECT, USER)
    ).toBeNull();
  });

  test('ignores corrupted local data', () => {
    rememberKnownHousehold(PROJECT, USER, household);

    localStorage.setItem(
      localStorage.key(0),
      'invalid-json'
    );

    expect(
      readKnownHousehold(PROJECT, USER)
    ).toBeNull();
  });
});
