import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/load-ts.mjs';

const { withPortfolioWebsite } = loadModule('src/lib/profile/portfolio-link.ts');

test('loading a saved profile keeps every portfolio entry the member added', () => {
  const saved = 'https://site.example/\nלוגו למסעדה — https://behance.net/x\nאתר לחנות';
  assert.equal(withPortfolioWebsite(saved, undefined, 'https://site.example/'), saved);
});

test('the website is added once, first, when missing', () => {
  assert.equal(withPortfolioWebsite('עבודה א', undefined, 'https://site.example/'), 'https://site.example/\nעבודה א');
});

test('changing the website replaces only the old bare website line', () => {
  assert.equal(withPortfolioWebsite('https://old.example/\nhttps://old.example/case — מקרה', 'https://old.example/', 'https://new.example/'), 'https://new.example/\nhttps://old.example/case — מקרה');
});

test('removing the website keeps the other entries', () => {
  assert.equal(withPortfolioWebsite('https://old.example/\nעבודה א', 'https://old.example/', ''), 'עבודה א');
});
