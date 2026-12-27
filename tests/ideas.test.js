import { describe, it, expect } from 'vitest';
import { describeLink, parseLink } from '../src/lib/embeds.js';
import { classifyFile, fromBase64, splitBytes, sweepPlan, toBase64, usedFileIds, ORPHAN_MS } from '../src/lib/files.js';
import { createGroup, createIdea, emptyProject, ideaCounts, normalizeProject } from '../src/state/model.js';

describe('parseLink', () => {
  it('accepts links with or without a scheme', () => {
    expect(parseLink(' https://example.com/a?b=1 ')).toBe('https://example.com/a?b=1');
    expect(parseLink('splice.com/sounds/sample/abc')).toBe('https://splice.com/sounds/sample/abc');
  });
  it('refuses everything else', () => {
    for (const bad of ['', 'dark synths', 'word', 'javascript:alert(1)', 'data:text/html,x', 'file:///c:/a.wav', 'https://a:b@example.com', null]) {
      expect(parseLink(bad)).toBeNull();
    }
  });
});

describe('describeLink', () => {
  const src = url => describeLink(url).src;
  it('builds players for known sites', () => {
    expect(src('https://www.instagram.com/reel/C8q_-x/?igsh=abc')).toBe('https://www.instagram.com/reel/C8q_-x/embed/');
    expect(src('https://www.instagram.com/some.one/reels/C8q/')).toBe('https://www.instagram.com/reel/C8q/embed/');
    expect(src('https://www.instagram.com/p/C8q/')).toBe('https://www.instagram.com/p/C8q/embed/');
    expect(src('https://ca.pinterest.com/pin/foggy-forest--123456/')).toBe('https://assets.pinterest.com/ext/embed.html?id=123456');
    expect(src('https://www.pinterest.co.uk/pin/123456/')).toBe('https://assets.pinterest.com/ext/embed.html?id=123456');
    expect(src('https://youtu.be/dQw4w9WgXcQ?t=1m5s')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=65');
    expect(src('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(src('https://open.spotify.com/intl-de/track/11dF?si=x')).toBe('https://open.spotify.com/embed/track/11dF');
  });
  it('leaves other links without a player', () => {
    for (const url of ['https://splice.com/sounds/x', 'https://pin.it/abc', 'https://www.instagram.com/someone/', 'https://instagram.com.evil.test/reel/abc', 'https://notpinterest.com/pin/123/', 'https://youtube.com/watch?v=no']) {
      expect(src(url)).toBeUndefined();
    }
  });
});

describe('files', () => {
  it('classifies by type, then by extension for untyped sounds', () => {
    expect(classifyFile({ type: 'image/png', name: 'a.png' }).kind).toBe('image');
    expect(classifyFile({ type: '', name: 'KICK.WAV' })).toEqual({ kind: 'audio', type: 'audio/wav' });
    expect(classifyFile({ type: 'text/html', name: 'a.wav' })).toBeNull();
    expect(classifyFile({ type: '', name: 'notes' })).toBeNull();
  });
  it('splits into parts that join back together, and round-trips base64', () => {
    const bytes = Uint8Array.from({ length: 100001 }, (_, i) => i % 256);
    const parts = splitBytes(bytes, 40000);
    expect(parts.map(p => p.length)).toEqual([40000, 40000, 20001]);
    expect(Buffer.concat(parts).equals(Buffer.from(bytes))).toBe(true);
    expect(Buffer.from(fromBase64(toBase64(bytes))).equals(Buffer.from(bytes))).toBe(true);
  });
  it('marks unused files first and removes them only after a week', () => {
    const now = 1e12;
    const plan = sweepPlan([
      { id: 'used', orphanAt: 0 }, { id: 'back', orphanAt: 5 }, { id: 'new', orphanAt: 0 },
      { id: 'recent', orphanAt: now - 1000 }, { id: 'old', orphanAt: now - ORPHAN_MS - 1 },
    ], new Set(['used', 'back']), now);
    expect(plan).toEqual({ mark: ['new'], unmark: ['back'], remove: ['old'] });
  });
});

describe('ideas in the model', () => {
  it('loads projects saved before ideas existed', () => {
    const old = emptyProject();
    delete old.ideas;
    expect(normalizeProject(old).ideas).toEqual([]);
  });
  it('keeps valid ideas and drops unsafe or broken ones', () => {
    const p = emptyProject();
    const g = createGroup(p, 'Opener');
    p.groups.push(g);
    const img = createIdea('image', { fileId: 'abc123', groupId: g.id, title: 'Fog' });
    const link = createIdea('link', { url: 'https://example.com/', groupId: 'gone' });
    p.ideas = [img, link, null, createIdea('link', { url: 'javascript:alert(1)' }), createIdea('audio'),
      createIdea('image', { fileId: '../../x' }), createIdea('video', { fileId: 'abc' })];
    const n = normalizeProject(JSON.parse(JSON.stringify(p)));
    expect(n.ideas).toEqual([img, { ...link, groupId: '' }]);
    expect(ideaCounts(n).get(g.id)).toBe(1);
    expect([...usedFileIds({ projects: [n] })]).toEqual(['abc123']);
  });
});
