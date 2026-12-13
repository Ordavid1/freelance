import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APPROVAL_REQUIRED_SOURCES, BLOCKED_SOURCES, ORIGIN_POLICY, hostPolicy, isHostAllowedForSource, normaliseHost, originMay,
} from '../src/lib/external/policy.ts';

const ORIGINS = ['native', 'showcase', 'external'];

test('origin policy: every surface has a rule for every origin, with a note', () => {
  for (const [surface, rules] of Object.entries(ORIGIN_POLICY)) {
    for (const o of ORIGINS) {
      assert.equal(typeof rules[o].may, 'boolean', `${surface}/${o}`);
      assert.ok(rules[o].note.length > 0);
    }
  }
});

// One test per surface (plan 6.1): [native, showcase, external]
const EXPECTED = {
  workspaceFeed: [true, true, true],
  availableCounters: [true, false, false],
  proposalsMessages: [true, false, false],
  detailPage: [true, false, false],
  discovery: [true, false, false],
  mcp: [true, false, true],
  notificationDigests: [true, false, false],
  headhunterCounters: [true, false, false],
  marketMarker: [false, false, true],
  applyFlow: [true, false, true],
};
for (const [surface, expected] of Object.entries(EXPECTED)) {
  test(`origin policy: ${surface}`, () => {
    ORIGINS.forEach((o, i) => assert.equal(originMay(o, surface), expected[i], `${surface}/${o}`));
  });
}
test('origin policy: no surface is missing from the expectations', () => {
  assert.deepEqual(Object.keys(ORIGIN_POLICY).sort(), Object.keys(EXPECTED).sort());
});

test('source lists: every entry has hosts and a reason; no host is in both lists', () => {
  const all = [...BLOCKED_SOURCES, ...APPROVAL_REQUIRED_SOURCES];
  for (const s of all) { assert.ok(s.hosts.length > 0, s.id); assert.ok(s.reason.length > 10, s.id); }
  const blocked = new Set(BLOCKED_SOURCES.flatMap((s) => s.hosts));
  for (const s of APPROVAL_REQUIRED_SOURCES) for (const h of s.hosts) assert.ok(!blocked.has(h), h);
  assert.deepEqual(BLOCKED_SOURCES.map((s) => s.id), ['xplace', 'scholargigs', 'zehmizeh', 'upwork', 'freelancer', 'linkedin', 'facebook', 'careerjet', 'indeed', 'glassdoor', 'google-jobs', 'whatsapp', 'telegram']);
  assert.deepEqual(APPROVAL_REQUIRED_SOURCES.map((s) => s.id), ['drushim', 'alljobs', 'jobmaster', 'jobnet']);
});

test('hostPolicy: every blocked source host and its subdomains are blocked', () => {
  for (const s of BLOCKED_SOURCES) for (const h of s.hosts) {
    assert.equal(hostPolicy(h), 'blocked', h);
    assert.equal(hostPolicy(`m.${h}`), 'blocked', `m.${h}`);
  }
  assert.equal(hostPolicy('www.xplace.com'), 'blocked');
  assert.equal(hostPolicy('m.xplace.com'), 'blocked');
});

test('hostPolicy: approval-required hosts and their subdomains', () => {
  for (const s of APPROVAL_REQUIRED_SOURCES) for (const h of s.hosts) {
    assert.equal(hostPolicy(h), 'approval-required', h);
    assert.equal(hostPolicy(`sub.${h}`), 'approval-required');
  }
  assert.equal(hostPolicy('www.drushim.co.il'), 'approval-required');
});

test('hostPolicy: ordinary hosts are allowed', () => {
  for (const h of ['drushimavodot.co.il', 'www.drushimavodot.co.il', 'example.com', 'jobs.example.org']) assert.equal(hostPolicy(h), 'allowed', h);
});

test('hostPolicy: look-alikes are not mistaken for a listed host', () => {
  for (const h of ['drushimavodot.co.il', 'notdrushim.co.il', 'drushim.co.il.evil.example', 'xplace.com.evil.example', 'myxplace.com', 'drushim-co-il.com'])
    assert.equal(hostPolicy(h), 'allowed', h);
});

test('hostPolicy: case, trailing dot, port and credentials do not dodge the lookup', () => {
  assert.equal(hostPolicy('WWW.Drushim.CO.IL'), 'approval-required');
  assert.equal(hostPolicy('drushim.co.il.'), 'approval-required');
  assert.equal(hostPolicy('XPLACE.com.'), 'blocked');
  assert.equal(hostPolicy('xplace.com:443'), 'blocked');
  assert.equal(hostPolicy('user:pw@xplace.com'), 'blocked');
  assert.equal(hostPolicy('https://user@www.drushim.co.il:8443/x'), 'approval-required');
});

test('hostPolicy: unparseable hosts and IP addresses are never allowed', () => {
  for (const h of ['', '   ', '127.0.0.1', '10.0.0.5', '2130706433', '0x7f.1', '[::1]', '::1', 'localhost', 'a b.com', 'exa_mple.com', 'a..com', '.com', 'foo.com/bar'])
    assert.equal(hostPolicy(h), 'blocked', JSON.stringify(h));
  assert.equal(hostPolicy(undefined), 'blocked');
});

test('normaliseHost', () => {
  assert.equal(normaliseHost('Example.COM.'), 'example.com');
  assert.equal(normaliseHost('example.com:8080'), 'example.com');
  assert.equal(normaliseHost('u:p@example.com'), 'example.com');
  assert.equal(normaliseHost('https://Example.com/path?q=1'), 'example.com');
  for (const bad of ['', '1.2.3.4', '[::1]', 'localhost', 'a/b', 'x..y.com']) assert.equal(normaliseHost(bad), null, bad);
});

test('isHostAllowedForSource: accepts exact https host without port or credentials', () => {
  const allow = ['drushimavodot.co.il', 'www.drushimavodot.co.il'];
  assert.equal(isHostAllowedForSource('https://drushimavodot.co.il/feed.json', allow), true);
  assert.equal(isHostAllowedForSource('https://WWW.drushimavodot.co.il/x', allow), true);
});

test('isHostAllowedForSource: refuses non-https, port, credentials, other hosts, trailing dot, IPs, garbage', () => {
  const allow = ['drushimavodot.co.il', '127.0.0.1'];
  assert.equal(isHostAllowedForSource('http://drushimavodot.co.il/x', allow), false);
  assert.equal(isHostAllowedForSource('https://drushimavodot.co.il:8443/x', allow), false);
  assert.equal(isHostAllowedForSource('https://user:pw@drushimavodot.co.il/x', allow), false);
  assert.equal(isHostAllowedForSource('https://user@drushimavodot.co.il/x', allow), false);
  assert.equal(isHostAllowedForSource('https://sub.drushimavodot.co.il/x', allow), false);
  assert.equal(isHostAllowedForSource('https://drushimavodot.co.il./x', allow), false);
  assert.equal(isHostAllowedForSource('https://127.0.0.1/x', allow), false);
  assert.equal(isHostAllowedForSource('not a url', allow), false);
  assert.equal(isHostAllowedForSource('ftp://drushimavodot.co.il/x', allow), false);
});

test('isHostAllowedForSource: a listed host that the deny-list blocks stays refused', () => {
  assert.equal(isHostAllowedForSource('https://www.xplace.com/x', ['www.xplace.com']), false);
  assert.equal(isHostAllowedForSource('https://www.drushim.co.il/x', ['www.drushim.co.il']), false);
  assert.equal(isHostAllowedForSource('https://m.xplace.com/x', ['m.xplace.com']), false);
});

test('isHostAllowedForSource: look-alike hosts only pass when listed exactly', () => {
  assert.equal(isHostAllowedForSource('https://drushim.co.il.evil.example/x', ['drushim.co.il']), false);
  assert.equal(isHostAllowedForSource('https://notdrushim.co.il/x', ['drushim.co.il']), false);
  assert.equal(isHostAllowedForSource('https://drushimavodot.co.il/x', ['drushim.co.il']), false);
});
