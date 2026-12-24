// Shared by the pages (src/editor/liveDoc.js) and the server
// (utils/liveDocs.js), so it is a CommonJS file like src/Actions.js.

// True when `index` falls inside an emoji or other two-unit character.
const splitsCharacter = (text, index) => {
  const before = text.charCodeAt(index - 1);
  const after = text.charCodeAt(index);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
};

// The one edit that turns `from` into `to`: replace from `start` to `end`
// with `text`. Returns null when they are equal.
const diffText = (from, to) => {
  if (from === to) return null;
  const shorter = Math.min(from.length, to.length);
  let start = 0;
  while (start < shorter && from[start] === to[start]) start += 1;
  if (splitsCharacter(from, start) || splitsCharacter(to, start)) start -= 1;
  let tail = 0;
  while (tail < shorter - start && from[from.length - 1 - tail] === to[to.length - 1 - tail]) tail += 1;
  if (tail && (splitsCharacter(from, from.length - tail) || splitsCharacter(to, to.length - tail))) tail -= 1;
  return { start, end: from.length - tail, text: to.slice(start, to.length - tail) };
};

// Makes a Yjs text say `next`, changing only the part that differs so that
// everyone's cursor elsewhere stays put.
const replaceText = (yText, next) => {
  const edit = diffText(yText.toString(), next);
  if (!edit) return;
  if (edit.end > edit.start) yText.delete(edit.start, edit.end - edit.start);
  if (edit.text) yText.insert(edit.start, edit.text);
};

module.exports = { diffText, replaceText };
