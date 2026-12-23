import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { locales_options } from '../i18n';
import en from './en.json';

const keys = Object.keys(en).filter(key => key.startsWith('routing_'));

describe('routing translations', () => {
	it.each(Object.keys(locales_options))('%s has every routing message', lang => {
		const messages = JSON.parse(readFileSync(new URL(`./${lang}.json`, import.meta.url), 'utf8'));
		for (const key of keys) {
			expect(typeof messages[key], `${lang}: ${key}`).toBe('string');
			expect(messages[key].trim(), `${lang}: ${key}`).not.toBe('');
		}
		for (const key of ['routing_modes_count', 'routing_stop_count']) {
			expect(messages[key]).toMatch(/\{n(?:\}|,)/);
		}
	});
});
