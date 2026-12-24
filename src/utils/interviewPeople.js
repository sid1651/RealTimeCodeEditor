// True when the interview room is open in two or more places but every one of
// them is the same account, so nobody can take the candidate's side.
export const isOnlyYouTwice = (clients) => {
  if (!Array.isArray(clients) || clients.length < 2) return false;
  const [first] = clients;
  return Boolean(first?.userId) && clients.every((client) => client?.userId === first.userId);
};
