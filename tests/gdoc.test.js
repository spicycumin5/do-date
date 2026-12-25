import { describe, it, expect } from 'vitest';
import { parseDocUrl } from '../src/lib/gdoc.js';
import { normalizeProject } from '../src/state/model.js';

describe('parseDocUrl', () => {
  it('accepts Google Docs and Drive file links', () => {
    for (const url of [
      'https://docs.google.com/document/d/aB_1-x/edit?usp=sharing',
      'https://docs.google.com/document/u/0/d/aB1/edit?tab=t.0#heading=h.1',
      'https://drive.google.com/file/d/aB1/view',
      'https://drive.google.com/open?id=aB1',
    ]) expect(parseDocUrl(url)).toBe(url);
  });

  it('tidies a pasted link', () => {
    expect(parseDocUrl('  docs.google.com/document/d/aB1/edit ')).toBe('https://docs.google.com/document/d/aB1/edit');
    expect(parseDocUrl('http://docs.google.com/document/d/aB1')).toBe('https://docs.google.com/document/d/aB1');
  });

  it('rejects everything else', () => {
    for (const bad of [
      '', null, undefined, 'my lyrics', 'javascript:alert(1)', 'https://example.com/document/d/aB1',
      'https://docs.google.com.evil.com/document/d/aB1', 'https://docs.google.com@evil.com/document/d/aB1',
      'https://docs.google.com/document/u/0/', 'https://drive.google.com/drive/my-drive',
    ]) expect(parseDocUrl(bad)).toBeNull();
  });

  it('drops unsafe links from imported data', () => {
    const p = normalizeProject({ groups: [{ docUrl: 'javascript:alert(1)' }, { docUrl: 'https://docs.google.com/document/d/a' }, {}] });
    expect(p.groups.map(g => g.docUrl)).toEqual(['', 'https://docs.google.com/document/d/a', '']);
  });
});
