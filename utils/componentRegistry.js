// Install codes for Community components, and the file package that
// `npx kodikos add <code>` downloads. A code looks like "dashboard/siddhu":
// the component's name, then its author. It is given once, when the component
// is first published, and stays the same after that.
const { normalizePath, readRoomFiles } = require('./projectFiles');

const SEGMENT_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ROOM_ID_PATTERN = /^[A-Za-z0-9-]{6,64}$/;
const MAX_SEGMENT = 40;

const slugify = (value, fallback) => {
  const slug = `${value || ''}`
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SEGMENT)
    .replace(/-+$/g, '');
  return slug || fallback;
};

const baseComponentCode = (title, authorName) => (
  `${slugify(title, 'component')}/${slugify(authorName, 'creator')}`
);

// "Dashboard/Siddhu", " dashboard/siddhu/ " -> "dashboard/siddhu"; anything else -> null.
const parseComponentCode = (input) => {
  const value = `${input || ''}`.trim().toLowerCase().replace(/^\/+|\/+$/g, '');
  const parts = value.split('/');
  if (parts.length !== 2) return null;
  if (!parts.every((part) => part.length <= MAX_SEGMENT + 4 && SEGMENT_PATTERN.test(part))) return null;
  return `${parts[0]}/${parts[1]}`;
};

const isRoomIdLike = (value) => ROOM_ID_PATTERN.test(`${value || ''}`);

// Picks the first free code: "name/author", then "name-2/author", "name-3/author"...
// `isTaken(code)` resolves true when another room already holds the code.
const allocateComponentCode = async (title, authorName, isTaken) => {
  const base = baseComponentCode(title, authorName);
  const [name, author] = base.split('/');
  for (let n = 1; n <= 200; n += 1) {
    const candidate = n === 1 ? base : `${name}-${n}/${author}`;
    // eslint-disable-next-line no-await-in-loop
    if (!(await isTaken(candidate))) return candidate;
  }
  return `${name}-${Date.now().toString(36)}/${author}`;
};

const installCommandFor = (code) => `npx kodikos add ${code}`;

// The public, read-only package for one published component.
const buildComponentPackage = (room, { siteUrl = '' } = {}) => {
  const component = room.community?.component || {};
  const { files } = readRoomFiles(room);
  const list = Object.entries(files || {})
    .filter(([path, content]) => !path.endsWith('/') && typeof content === 'string')
    .map(([path, content]) => ({ path: normalizePath(path), content }))
    .filter((file) => file.path && !file.path.endsWith('/'))
    .sort((a, b) => a.path.localeCompare(b.path));

  const code = component.code || '';
  const [name = 'component'] = code.split('/');

  return {
    code,
    name,
    roomId: room.roomId,
    title: room.title,
    summary: component.summary || '',
    language: room.language,
    framework: component.framework || room.language,
    category: component.category || 'ui',
    dependencies: Array.isArray(component.dependencies) ? component.dependencies : [],
    usageExample: component.usageExample || '',
    author: room.owner?.name || 'Kodikos Creator',
    publishedAt: component.publishedAt || null,
    updatedAt: room.updatedAt || null,
    installCommand: code ? installCommandFor(code) : '',
    url: siteUrl ? `${siteUrl.replace(/\/+$/, '')}/community/components/${room.roomId}` : '',
    files: list,
  };
};

module.exports = {
  allocateComponentCode,
  baseComponentCode,
  buildComponentPackage,
  installCommandFor,
  isRoomIdLike,
  parseComponentCode,
  slugify,
};
