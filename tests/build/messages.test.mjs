import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// App Store Connect rejects a Safari extension whose messages.json description
// is longer than 112 characters (altool error 90862), so keep every locale short.
const APP_STORE_DESCRIPTION_LIMIT = 112;
const localesDir = join(process.cwd(), 'extension', '_locales');
const locales = readdirSync(localesDir).filter((name) => !name.startsWith('.'));

describe('extension description', () => {
  it('has at least one locale to validate', () => {
    expect(locales.length).toBeGreaterThan(0);
  });

  for (const locale of locales) {
    it(`keeps the ${locale} description within the App Store limit`, () => {
      const messages = JSON.parse(readFileSync(join(localesDir, locale, 'messages.json'), 'utf8'));
      expect(messages.extensionDescription.message.length).toBeLessThanOrEqual(APP_STORE_DESCRIPTION_LIMIT);
    });
  }
});
