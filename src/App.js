import { BrowserRouter ,Routes,Route} from 'react-router-dom';
import Home from './pages/Home';
import EditorPage from './pages/EditorPage';
import './App.css';
import { Toaster } from 'react-hot-toast';
import LandingPage from './pages/landingpage';
import Signlog from './pages/signlog';
import Signup from './pages/signup';
import GitHubAuthCallback from './pages/GitHubAuthCallback';
import ReactStudioPage from './pages/ReactStudioPage';
import PythonRoomPage from './pages/PythonRoomPage';
import CRoomPage from './pages/CRoomPage';
import CppRoomPage from './pages/CppRoomPage';
import DashboardPage from './pages/DashboardPage';
import CommunityPage from './pages/CommunityPage';
import CommunityProjectPage from './pages/CommunityProjectPage';
import CommunityComponentPage from './pages/CommunityComponentPage';
import CommunityEmbedPage from './pages/CommunityEmbedPage';
import FavoritesPage from './pages/FavoritesPage';
import TrashPage from './pages/TrashPage';
import SettingsPage from './pages/SettingsPage';
import { ToastContainer } from 'react-toastify';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import ProtectedRoute from './components/ProtectedRoute';
import PublicHomeRoute from './components/PublicHomeRoute';
import ConnectAIPage from './pages/ConnectAIPage';
import McpConsentPage from './pages/McpConsentPage';
import AgentLinkPage from './pages/AgentLinkPage';
import ConnectorsPage from './pages/ConnectorsPage';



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
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
