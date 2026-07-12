import React from 'react';
import DashboardSidebar from './DashboardSidebar';

// Shared shell for every workspace page: the dashboard navigation rail on the
// left, page content on the right, with the brand aurora/grid background.
const WorkspaceLayout = ({ active, counts, children }) => (
  <div className="dashboardPage workspaceLayoutPage">
    <DashboardSidebar active={active} counts={counts} />
    <div className="workspaceLayoutContent">
      {children}
    </div>
  </div>
);

export default WorkspaceLayout;
