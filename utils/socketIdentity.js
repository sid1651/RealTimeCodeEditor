// Who is behind a live connection. The browser sends its sign-in token when it
// connects; everything else it says about itself (a user id in the join
// message, for example) is only a claim and must not be trusted.
//
// A connection without a valid sign-in is still accepted, but has no user, so
// it cannot join a room. Refusing it outright would make the page retry
// silently instead of showing why.
const jwt = require('jsonwebtoken');

const createSocketIdentity = ({ User, verify = (token) => jwt.verify(token, process.env.JWT_SECRET) }) => (
  async (socket, next) => {
    socket.data.user = null;
    const token = socket.handshake.auth?.token;
    if (typeof token === 'string' && token) {
      let userId = null;
      try {
        userId = verify(token)?.userId;
      } catch (error) {
        userId = null; // expired or forged
      }
      if (typeof userId === 'string' && userId) {
        try {
          const user = await User.findById(userId).select('name').lean();
          if (user) socket.data.user = { id: String(user._id), name: user.name || 'Anonymous' };
        } catch (error) {
          console.error('Failed to check who connected:', error.message);
        }
      }
    }
    next();
  }
);

module.exports = { createSocketIdentity };
