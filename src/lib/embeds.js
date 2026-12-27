// Recognizes links worth saving as ideas, and works out the player address for sites that offer one.
// Players are only ever built from an id matched here, never from the raw link.

const INSTAGRAM = /^\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([\w-]+)/;
const PIN = /^\/pin\/(?:[^/]*--)?(\d+)/;
const YOUTUBE_PATH = /^\/(?:shorts|embed|live)\/([\w-]{11})(?:\/|$)/;
const YOUTUBE_ID = /^[\w-]{11}$/;
const SPOTIFY = /^\/(?:intl-[\w-]+\/)?(track|album|playlist|episode|show|artist)\/(\w+)/;

/** Returns a clean http(s) link, or null if `text` isn't one. The scheme is optional: "splice.com/sounds/…" works. */
export function parseLink(text) {
  const raw = String(text ?? '').trim();
  if (!raw || /\s/.test(raw)) return null;
  const hasScheme = /^https?:\/\//i.test(raw);
  if (!hasScheme && !/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(raw)) return null;
  try {
    const u = new URL(hasScheme ? raw : `https://${raw}`);
    return u.username || u.password ? null : u.href;
  } catch (e) { return null; }
}

/** "1m30s", "90s" or "90" → 90 */
function seconds(t) {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(t || '');
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
}

/**
 * How to show a saved link: `site` and `label` always; `src` (plus `shape`, which sizes the frame) when the site
 * has a player. `shape` is 'video' | 'tall' | 'pin' | 'track' | 'tracks'.
 */
export function describeLink(link) {
  const u = new URL(link);
  const host = u.hostname.replace(/^(www|m)\./, '');
  let m;

  if (host === 'instagram.com') {
    if ((m = INSTAGRAM.exec(u.pathname))) {
      const reel = m[1].startsWith('reel');
      return { site: 'Instagram', label: reel ? 'Instagram reel' : 'Instagram post', src: `https://www.instagram.com/${reel ? 'reel' : m[1]}/${m[2]}/embed/`, shape: 'tall' };
    }
    return { site: 'Instagram', label: 'Instagram' };
  }
  if (host === 'pin.it' || /^([a-z]{2}\.)?pinterest\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(host)) {
    m = host === 'pin.it' ? null : PIN.exec(u.pathname);
    return m
      ? { site: 'Pinterest', label: 'Pinterest pin', src: `https://assets.pinterest.com/ext/embed.html?id=${m[1]}`, shape: 'pin' }
      : { site: 'Pinterest', label: 'Pinterest' };
  }
  if (host === 'youtu.be' || host === 'youtube.com' || host === 'music.youtube.com') {
    const id = host === 'youtu.be' ? u.pathname.slice(1).split('/')[0]
      : u.pathname === '/watch' ? u.searchParams.get('v') : YOUTUBE_PATH.exec(u.pathname)?.[1];
    if (!YOUTUBE_ID.test(id || '')) return { site: 'YouTube', label: 'YouTube' };
    const start = seconds(u.searchParams.get('t') || u.searchParams.get('start'));
    return {
      site: 'YouTube', label: 'YouTube video',
      src: `https://www.youtube-nocookie.com/embed/${id}${start ? `?start=${start}` : ''}`,
      shape: u.pathname.startsWith('/shorts/') ? 'tall' : 'video',
    };
  }
  if (host === 'open.spotify.com' && (m = SPOTIFY.exec(u.pathname))) {
    return { site: 'Spotify', label: `Spotify ${m[1]}`, src: `https://open.spotify.com/embed/${m[1]}/${m[2]}`, shape: m[1] === 'track' || m[1] === 'episode' ? 'track' : 'tracks' };
  }
  if (host === 'splice.com') return { site: 'Splice', label: 'Splice' };
  return { site: host, label: host };
}
