import { isOnlyYouTwice } from './interviewPeople';

const tab = (userId, socketId) => ({ userId, socketId });

test('one account in two places has no candidate', () => {
  expect(isOnlyYouTwice([tab('owner', 'a'), tab('owner', 'b')])).toBe(true);
});

test('a real candidate, one person alone, or an unknown account is not flagged', () => {
  expect(isOnlyYouTwice([tab('owner', 'a'), tab('owner', 'b'), tab('ravi', 'c')])).toBe(false);
  expect(isOnlyYouTwice([tab('owner', 'a')])).toBe(false);
  expect(isOnlyYouTwice([tab(null, 'a'), tab(null, 'b')])).toBe(false);
  expect(isOnlyYouTwice(undefined)).toBe(false);
});
