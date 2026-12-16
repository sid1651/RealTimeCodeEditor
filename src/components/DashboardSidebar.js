import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, Compass, Plugs, Settings, Sparkles, Star, Trash2, LogOut } from '../icons';
import { useAuth } from '../context/AuthContext';
import ThemeToggle from './ThemeToggle';

export const SIDEBAR_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: Sparkles, path: '/dashboard' },
  { id: 'community', label: 'Community', icon: Compass, path: '/community' },
  { id: 'favorites', label: 'Favorites', icon: Star, path: '/favorites' },
  { id: 'trash', label: 'Trash', icon: Trash2, path: '/trash' },
  { id: 'agents', label: 'AI agents', icon: Bot, path: '/connect' },
  { id: 'connectors', label: 'Connectors', icon: Plugs, path: '/connectors' },
  { id: 'settings', label: 'Settings', icon: Settings, path: '/settings' },
];

// The workspace navigation rail. `counts` is optional — pages that don't
// fetch rooms simply render the nav without number badges.
const DashboardSidebar = ({ active, counts = {} }) => {
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  return (
    <aside className="dashboardSidebar" data-tour-id="sidebar">
      <div className="dashboardBrand">
        <img src="/logo-dark.png" alt="Kodikos logo" />
        <div>
          <p className="dashboardBrandEyebrow">Workspace OS</p>
          <h2>Kodikos</h2>
        </div>
      </div>

      <nav className="dashboardNav">
        {SIDEBAR_ITEMS.map((item) => {
          const Icon = item.icon;
          const count = counts[item.id];

          return (
            <button
              key={item.id}
              type="button"
              className={`dashboardNavItem ${active === item.id ? 'active' : ''}`}
              onClick={() => navigate(item.path)}
            >
              <span className="dashboardNavLabel">
                <Icon size={17} />
                {item.label}
              </span>
              {typeof count === 'number' ? <span className="dashboardNavCount">{count}</span> : null}
            </button>
          );
        })}
      </nav>

      <div className="dashboardSidebarFoot">
        <div className="dashboardUserCard">
          <div className="dashboardUserAvatar">{user?.name?.[0] || 'K'}</div>
          <div>
            <p>{user?.name || 'Kodikos User'}</p>
            <span>{user?.email}</span>
          </div>
        </div>
        <ThemeToggle />
        <button
          type="button"
          className="dashboardLogout"
          onClick={() => {
            logout();
            navigate('/', { replace: true });
          }}
        >
          <LogOut size={16} /> Sign Out
        </button>
      </div>
    </aside>
  );
};

export default DashboardSidebar;
