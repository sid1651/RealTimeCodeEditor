# Getting Started with Create React App

This project was bootstrapped with [Create React App](https://github.com/facebook/create-react-app).

## Available Scripts

In the project directory, you can run:

### `npm start`

Runs the app in the development mode.\
Open [http://localhost:3000](http://localhost:3000) to view it in your browser.

The page will reload when you make changes.\
You may also see any lint errors in the console.

### `npm test`

Launches the test runner in the interactive watch mode.\
See the section about [running tests](https://facebook.github.io/create-react-app/docs/running-tests) for more information.

### `npm run build`

Builds the app for production to the `build` folder.\
It correctly bundles React in production mode and optimizes the build for the best performance.

The build is minified and the filenames include the hashes.\
Your app is ready to be deployed!

See the section about [deployment](https://facebook.github.io/create-react-app/docs/deployment) for more information.

### `npm run eject`

**Note: this is a one-way operation. Once you `eject`, you can't go back!**

If you aren't satisfied with the build tool and configuration choices, you can `eject` at any time. This command will remove the single build dependency from your project.

Instead, it will copy all the configuration files and the transitive dependencies (webpack, Babel, ESLint, etc) right into your project so you have full control over them. All of the commands except `eject` will still work, but they will point to the copied scripts so you can tweak them. At this point you're on your own.

You don't have to ever use `eject`. The curated feature set is suitable for small and middle deployments, and you shouldn't feel obligated to use this feature. However we understand that this tool wouldn't be useful if you couldn't customize it when you are ready for it.

## Learn More

You can learn more in the [Create React App documentation](https://facebook.github.io/create-react-app/docs/getting-started).

To learn React, check out the [React documentation](https://reactjs.org/).

### Code Splitting

This section has moved here: [https://facebook.github.io/create-react-app/docs/code-splitting](https://facebook.github.io/create-react-app/docs/code-splitting)

### Analyzing the Bundle Size

This section has moved here: [https://facebook.github.io/create-react-app/docs/analyzing-the-bundle-size](https://facebook.github.io/create-react-app/docs/analyzing-the-bundle-size)

### Making a Progressive Web App

This section has moved here: [https://facebook.github.io/create-react-app/docs/making-a-progressive-web-app](https://facebook.github.io/create-react-app/docs/making-a-progressive-web-app)

### Advanced Configuration

This section has moved here: [https://facebook.github.io/create-react-app/docs/advanced-configuration](https://facebook.github.io/create-react-app/docs/advanced-configuration)

### Deployment
Kodikos - Real-Time Collaborative Code Editor

Kodikos is a real-time collaborative code editor that allows multiple users to write and edit code simultaneously in the same room. Built using modern web technologies, it provides a smooth and interactive coding experience with live updates, authentication, and secure communication.

✨ Features

✅ Real-Time Collaboration using Socket.IO (one server per room, instant code sync)

✅ Multi-language Code Editor (HTML, CSS, JS using CodeMirror)

✅ User Authentication (JWT-based secure login/signup)

✅ Room-Based Sessions (unique room IDs for collaborative editing)

✅ Responsive UI built with React

✅ REST API Integration for user management and session handling

✅ Database Support (MongoDB for users & room data)

✅ Scalable Architecture with Express backend & WebSocket integration

🛠 Tech Stack

Frontend: React, CodeMirror, Socket.IO Client

Backend: Node.js, Express.js, Socket.IO

Database: MongoDB (Mongoose for ORM)

Authentication: JWT (JSON Web Token)

Styling: CSS / TailwindCSS (if used)

Others: REST API, bcrypt for password hashing

📂 Project Structure
kodikos/
├── client/               # React frontend
│   ├── public/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── App.js
│   │   └── index.js
├── server/               # Node.js backend
│   ├── controllers/
│   ├── models/
│   ├── routes/
│   ├── utils/
│   ├── server.js
│   └── Actions.js
├── .env                  # Environment variables
├── package.json
└── README.md

⚙️ Installation & Setup
1. Clone the repository
git clone https://github.com/your-username/kodikos.git
cd kodikos

2. Setup Environment Variables

Create a `.env` file with the following variables:

PORT=5000
MONGO_URI=your_mongo_connection_string
JWT_SECRET=your_jwt_secret
SMTP_USER=your_gmail_address
SMTP_PASS=your_gmail_app_password
SENDER_EMAIL=rushitgoyal@gmail.com

The verification email sender is read from `SENDER_EMAIL`.

Optional: `COMPOSIO_API_KEY` turns on **Connectors** (see below). See `.env.example` for every variable.

🔌 Connectors (your apps, used by Kódikos AI)

The Connectors page (`/connectors`, in the dashboard sidebar) lists apps such as GitHub, Gmail, Google Drive/Docs/Sheets/Calendar, Notion, Slack and Supabase. A signed-in user searches or filters by category, clicks Connect, signs in to the app, and finds it under Installed. In a room, when their message to the AI names a connected app ("open a GitHub issue for this bug"), the AI gets a few of that app's tools and acts on the user's own account.

How it works:

- [Composio](https://composio.dev) hosts the catalog, the OAuth sign-in and the tokens. Kódikos stores no third-party tokens; it sends Composio only the Kódikos user id. Set `COMPOSIO_API_KEY` (a project API key from https://platform.composio.dev) on the server. Without it, `/api/connectors/*` answers 503 and the page says Connectors aren't configured.
- Server: `routes/connectorRoutes.js` (signed-in only): `GET /api/connectors/catalog?search=&category=&cursor=` (cached 10 min), `GET /categories`, `GET /connections`, `POST /connect {toolkit}` (returns the app's sign-in URL), `GET /connections/:id`, `DELETE /connections/:id`. The REST client is `utils/composio.js`.
- AI: `utils/connectorTools.js` adds tools to the room assistant (`POST /api/ai/chat`) only for apps on an allow-list (`CONNECTOR_AI_TOOLKITS`) that the user has connected and that the message names. At most 4 tools per app and 8 in all, so the prompt stays small.
- After sign-in, Composio sends the browser back to `CLIENT_URL/connectors` (or the server's own address when `CLIENT_URL` isn't set).

For production, add your own OAuth app per provider in the Composio dashboard (Auth Configs → your client id and secret, redirect URI from Composio). Sign-in screens then show Kódikos instead of Composio, and you get your own provider rate limits. Kódikos prefers such an auth config over Composio's shared one automatically.

3. Install dependencies
Backend
cd server
npm install

Frontend
cd ../client
npm install

4. Run the application
Backend
cd server
npm start

Frontend
cd client
npm start

▶️ How It Works

User Authentication

Sign up or log in (credentials stored in MongoDB with hashed passwords using bcrypt).

JWT tokens generated for secure sessions.

Create/Join Room

Each room has a unique Room ID.

Users can share the Room ID with others to join the same coding session.

Real-Time Collaboration

Code changes in one user’s editor instantly reflect in all connected users' editors using Socket.IO.

One server per room ensures isolated sessions.

Security

JWT for authentication.

Room-based socket namespaces to prevent unauthorized access.

🖼️ Screenshots

(Add images later if available)

🚀 Deployment

Frontend: Vercel / Netlify

Backend: Render / Railway / AWS / DigitalOcean

Database: MongoDB Atlas

### Redis and rate limits

The server runs without Redis: one instance, with Socket.IO rooms and rate-limit counters in memory. Set `REDIS_URL` to turn Redis on:

- Socket.IO uses the [Redis Streams adapter](https://github.com/socketio/socket.io-redis-streams-adapter), so broadcasts reach people connected to other instances and connection state recovery keeps working.
- HTTP rate limits are counted in Redis (`rate-limit-redis`), shared by every instance.
- If Redis goes down, requests are let through without limits and the server keeps running; it reconnects on its own.

Room admission state (leaders, waiting lists) is still kept per instance, so more than one instance also needs sticky sessions; Redis alone does not make that state shared.

HTTP limits (per signed-in user, else per IP; a JSON `429` with a `message` and `retryAfterSeconds` when exceeded):

| Routes | Default limit | Variable |
| --- | --- | --- |
| all of `/api` (except `/api/health` and the agent helper's own routes) | 600 / minute | `RATE_LIMIT_API` |
| `/api/auth` login, register, Google, GitHub, OTP verify/resend, password change | 20 / 15 minutes | `RATE_LIMIT_AUTH` |
| `/api/execute` (paid code runs) | 20 / minute and 500 / day | `RATE_LIMIT_EXECUTE`, `RATE_LIMIT_EXECUTE_DAILY` |
| `/api/ai/chat` (in `routes/aiRoutes.js`, which `server.js` does not mount yet) | 12 / minute | `AI_REQUESTS_PER_MINUTE` |
| `/mcp` (per connected user) | 120 / minute | `RATE_LIMIT_MCP` |
| OAuth `/register`, `/token`, `/authorize`, `/revoke` | 60 / 15 minutes | `RATE_LIMIT_OAUTH` |
| `/api/agents/link/start` (helper pairing) | 10 / 15 minutes | `RATE_LIMIT_AGENT_LINK` |
| `/api/agents/link/poll` | 400 / 15 minutes | `RATE_LIMIT_AGENT_LINK_POLL` |
| `/api/agents/agent/*` (helper long-poll, status, task events) | 1200 / minute, far above normal use | `RATE_LIMIT_AGENT_HELPER` |
| `/api/agents/rooms/:roomId/tasks` (create, cancel) | 20 / minute | `RATE_LIMIT_AGENT_TASKS` |

Each socket may relay up to 40 `code-change` events a second (`SOCKET_CODE_CHANGES_PER_SECOND`); past that, only the latest code per editor is sent when the second ends, so nothing is lost. `RATE_LIMIT_DISABLED=true` turns the HTTP limits off. See `.env.example` for every variable.

📜 License

This project is licensed under the MIT License.

✅ Do you want me to include detailed commands for running in development mode vs production, API endpoints documentation, and socket event documentation inside this README? Or keep it simple and clean like above?

Also, should I add a section for future enhancements (like Monaco editor, theme support, file system integration)?

This section has moved here: [https://facebook.github.io/create-react-app/docs/deployment](https://facebook.github.io/create-react-app/docs/deployment)

### `npm run build` fails to minify

This section has moved here: [https://facebook.github.io/create-react-app/docs/troubleshooting#npm-run-build-fails-to-minify](https://facebook.github.io/create-react-app/docs/troubleshooting#npm-run-build-fails-to-minify)
