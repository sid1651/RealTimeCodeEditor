import { Suspense } from 'react';
import { BrowserRouter ,Routes,Route} from 'react-router-dom';
// Pages load on demand, but all styles stay in the first stylesheet, in this
// order: theme.css and studio-ui.css (index.js) must come after them.
import 'streamdown/styles.css';
import './components/InterviewPanel.css';
import './App.css';
import './pages/landing.css';
import './components/ProjectFileTree.css';
import './components/ThemeToggle.css';
import { Toaster } from 'react-hot-toast';
import { ToastContainer } from 'react-toastify';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import ProtectedRoute from './components/ProtectedRoute';
import PublicHomeRoute from './components/PublicHomeRoute';
import lazyPage from './utils/lazyPage';

const Home = lazyPage(() => import('./pages/Home'));
const EditorPage = lazyPage(() => import('./pages/EditorPage'));
const LandingPage = lazyPage(() => import('./pages/landingpage'));
const Signlog = lazyPage(() => import('./pages/signlog'));
const Signup = lazyPage(() => import('./pages/signup'));
const GitHubAuthCallback = lazyPage(() => import('./pages/GitHubAuthCallback'));
const ReactStudioPage = lazyPage(() => import('./pages/ReactStudioPage'));
const PythonRoomPage = lazyPage(() => import('./pages/PythonRoomPage'));
const CRoomPage = lazyPage(() => import('./pages/CRoomPage'));
const CppRoomPage = lazyPage(() => import('./pages/CppRoomPage'));
const DashboardPage = lazyPage(() => import('./pages/DashboardPage'));
const CommunityPage = lazyPage(() => import('./pages/CommunityPage'));
const CommunityProjectPage = lazyPage(() => import('./pages/CommunityProjectPage'));
const CommunityComponentPage = lazyPage(() => import('./pages/CommunityComponentPage'));
const CommunityEmbedPage = lazyPage(() => import('./pages/CommunityEmbedPage'));
const FavoritesPage = lazyPage(() => import('./pages/FavoritesPage'));
const TrashPage = lazyPage(() => import('./pages/TrashPage'));
const SettingsPage = lazyPage(() => import('./pages/SettingsPage'));
const ConnectAIPage = lazyPage(() => import('./pages/ConnectAIPage'));
const McpConsentPage = lazyPage(() => import('./pages/McpConsentPage'));
const AgentLinkPage = lazyPage(() => import('./pages/AgentLinkPage'));
const ConnectorsPage = lazyPage(() => import('./pages/ConnectorsPage'));

function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <div>
          <Toaster
            position="top-right"
            toastOptions={{
              success: {
                theme: {
                  primary: "#6F42C1",
                },
              },
            }}
          />
        </div>
        <BrowserRouter>
          <ToastContainer />
          <Suspense fallback={<div className="routeLoader">Loading…</div>}>
          <Routes>
            <Route path="/signup" element={<Signup/>}></Route>
            <Route path="/signin" element={<Signlog/>}></Route>
            <Route path="/auth/github/callback" element={<GitHubAuthCallback />}></Route>
            <Route path="/" element={<PublicHomeRoute />} ></Route>
            <Route path="/landing" element ={<LandingPage/>}></Route>
            <Route path="/dashboard" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} ></Route>
            <Route path="/favorites" element={<ProtectedRoute><FavoritesPage /></ProtectedRoute>} ></Route>
            <Route path="/trash" element={<ProtectedRoute><TrashPage /></ProtectedRoute>} ></Route>
            <Route path="/settings" element={<ProtectedRoute><SettingsPage /></ProtectedRoute>} ></Route>
            <Route path="/connect" element={<ProtectedRoute><ConnectAIPage /></ProtectedRoute>} ></Route>
            <Route path="/connect/authorize" element={<ProtectedRoute><McpConsentPage /></ProtectedRoute>} ></Route>
            <Route path="/connectors" element={<ProtectedRoute><ConnectorsPage /></ProtectedRoute>} ></Route>
            <Route path="/agents/link" element={<ProtectedRoute><AgentLinkPage /></ProtectedRoute>} ></Route>
            <Route path="/community" element={<ProtectedRoute><CommunityPage /></ProtectedRoute>} ></Route>
            <Route path="/community/components/:roomId" element={<CommunityComponentPage />} ></Route>
            <Route path="/community/:roomId" element={<CommunityProjectPage />} ></Route>
            <Route path="/embed/:roomId" element={<CommunityEmbedPage />} ></Route>
            <Route path="/home" element={<ProtectedRoute><Home /></ProtectedRoute>} ></Route>
            <Route path="/react-studio/:roomId" element={<ProtectedRoute><ReactStudioPage /></ProtectedRoute>} ></Route>
            <Route path="/python-room/:roomId" element={<ProtectedRoute><PythonRoomPage /></ProtectedRoute>} ></Route>
            <Route path="/c-room/:roomId" element={<ProtectedRoute><CRoomPage /></ProtectedRoute>} ></Route>
            <Route path="/cpp-room/:roomId" element={<ProtectedRoute><CppRoomPage /></ProtectedRoute>} ></Route>
            <Route path="/editor/:roomId" element={<ProtectedRoute><EditorPage /></ProtectedRoute>} ></Route>
          </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
