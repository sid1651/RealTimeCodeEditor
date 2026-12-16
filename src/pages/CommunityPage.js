import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import WorkspaceLayout from '../components/WorkspaceLayout';
import {
  ArrowLeft,
  Blocks,
  ChevronDown,
  Compass,
  Eye,
  Grid2x2,
  Heart,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from '../icons';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import {
  getCommunityComponents,
  getCommunityProjects,
  toggleCommunityComponentLike,
  toggleCommunityProjectLike,
  updateCommunityComponent,
} from '../utils/communityApi';
import { getUserRooms } from '../utils/roomApi';
import { getCommunityPreviewSrcDoc } from '../utils/communityPreview';
import { getRoomLanguageLabel } from '../utils/roomLanguage';

const PROJECT_LANGUAGE_FILTERS = ['all', 'vanilla', 'react', 'python', 'c', 'cpp'];
const COMPONENT_CATEGORY_FILTERS = ['all', 'navigation', 'hero', 'pricing', 'cards', 'forms', 'dashboard', 'ui'];
const COMPONENT_FRAMEWORK_FILTERS = ['all', 'react', 'vanilla', 'python', 'c', 'cpp'];
const COMPONENT_DIFFICULTY_FILTERS = ['all', 'starter', 'intermediate', 'advanced'];

const formatCount = (value) => new Intl.NumberFormat('en-US', { notation: 'compact' }).format(value || 0);

const formatPublishDate = (value) => {
  if (!value) {
    return 'Unknown date';
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return 'Unknown date';
  }

  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
};

const isWithinPublishWindow = (project, publishWindow) => {
  if (publishWindow === 'all') {
    return true;
  }

  const publishedAt = project.community?.publishedAt || project.createdAt;
  const publishedTime = new Date(publishedAt).getTime();
  if (Number.isNaN(publishedTime)) {
    return false;
  }

  const ageMs = Date.now() - publishedTime;

  if (publishWindow === '7d') {
    return ageMs <= 7 * 24 * 60 * 60 * 1000;
  }
  if (publishWindow === '30d') {
    return ageMs <= 30 * 24 * 60 * 60 * 1000;
  }
  if (publishWindow === '365d') {
    return ageMs <= 365 * 24 * 60 * 60 * 1000;
  }

  return true;
};

const sortProjects = (items, sortBy) => {
  const sorted = [...items];

  sorted.sort((left, right) => {
    const leftPublished = new Date(left.community?.publishedAt || left.createdAt || 0).getTime();
    const rightPublished = new Date(right.community?.publishedAt || right.createdAt || 0).getTime();

    if (sortBy === 'oldest') {
      return leftPublished - rightPublished;
    }

    if (sortBy === 'most-liked') {
      return (right.community?.likeCount || 0) - (left.community?.likeCount || 0) || rightPublished - leftPublished;
    }

    if (sortBy === 'most-viewed') {
      return (right.community?.viewCount || 0) - (left.community?.viewCount || 0) || rightPublished - leftPublished;
    }

    if (sortBy === 'title') {
      return left.title.localeCompare(right.title);
    }

    return rightPublished - leftPublished;
  });

  return sorted;
};

const sortComponents = (items, sortBy) => {
  const sorted = [...items];

  sorted.sort((left, right) => {
    const leftPublished = new Date(left.component?.publishedAt || left.updatedAt || 0).getTime();
    const rightPublished = new Date(right.component?.publishedAt || right.updatedAt || 0).getTime();

    if (sortBy === 'most-liked') {
      return (right.component?.likeCount || 0) - (left.component?.likeCount || 0) || rightPublished - leftPublished;
    }

    if (sortBy === 'most-viewed') {
      return (right.component?.viewCount || 0) - (left.component?.viewCount || 0) || rightPublished - leftPublished;
    }

    if (sortBy === 'title') {
      return left.title.localeCompare(right.title);
    }

    return rightPublished - leftPublished;
  });

  return sorted;
};

const getTopProjectTags = (projects) => Object.entries(
  projects.reduce((result, project) => {
    (project.community?.tags || []).forEach((tag) => {
      const normalizedTag = `${tag}`.trim().toLowerCase();
      if (normalizedTag) {
        result[normalizedTag] = (result[normalizedTag] || 0) + 1;
      }
    });
    return result;
  }, {})
)
  .sort(([, leftCount], [, rightCount]) => rightCount - leftCount)
  .slice(0, 6)
  .map(([tag]) => tag);

const emptyComponentForm = {
  roomId: '',
  summary: '',
  category: 'ui',
  framework: 'react',
  difficulty: 'starter',
  installCommand: 'npm install',
  usageExample: '',
  features: '',
  dependencies: '',
  repositoryUrl: '',
  demoUrl: '',
  docsUrl: '',
};

const CommunityPage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activeView, setActiveView] = useState('components');
  const [searchQuery, setSearchQuery] = useState('');

  const [projects, setProjects] = useState([]);
  const [components, setComponents] = useState([]);
  const [isProjectsLoading, setIsProjectsLoading] = useState(true);
  const [isComponentsLoading, setIsComponentsLoading] = useState(true);

  const [languageFilter, setLanguageFilter] = useState('all');
  const [publishWindow, setPublishWindow] = useState('all');
  const [projectSortBy, setProjectSortBy] = useState('newest');
  const [activeTag, setActiveTag] = useState('');

  const [componentCategory, setComponentCategory] = useState('all');
  const [componentFramework, setComponentFramework] = useState('all');
  const [componentDifficulty, setComponentDifficulty] = useState('all');
  const [componentSortBy, setComponentSortBy] = useState('newest');

  const [pendingProjectLikeId, setPendingProjectLikeId] = useState(null);
  const [pendingComponentLikeId, setPendingComponentLikeId] = useState(null);
  const [showFilters, setShowFilters] = useState(false);

  const [isSubmitModalOpen, setIsSubmitModalOpen] = useState(false);
  const [isRoomsLoading, setIsRoomsLoading] = useState(false);
  const [isPublishingComponent, setIsPublishingComponent] = useState(false);
  const [myRooms, setMyRooms] = useState([]);
  const [componentForm, setComponentForm] = useState(emptyComponentForm);

  useEffect(() => {
    const timeout = window.setTimeout(async () => {
      setIsProjectsLoading(true);
      try {
        const data = await getCommunityProjects(searchQuery.trim());
        setProjects(data.projects || []);
      } catch (error) {
        toast.error(error.response?.data?.message || 'Unable to load the community gallery.');
      } finally {
        setIsProjectsLoading(false);
      }
    }, 250);

    return () => window.clearTimeout(timeout);
  }, [searchQuery]);

  useEffect(() => {
    const timeout = window.setTimeout(async () => {
      setIsComponentsLoading(true);
      try {
        const data = await getCommunityComponents({
          q: searchQuery.trim() || undefined,
          category: componentCategory !== 'all' ? componentCategory : undefined,
          framework: componentFramework !== 'all' ? componentFramework : undefined,
          difficulty: componentDifficulty !== 'all' ? componentDifficulty : undefined,
        });
        setComponents(data.components || []);
      } catch (error) {
        toast.error(error.response?.data?.message || 'Unable to load community components.');
      } finally {
        setIsComponentsLoading(false);
      }
    }, 250);

    return () => window.clearTimeout(timeout);
  }, [searchQuery, componentCategory, componentFramework, componentDifficulty]);

  const topProjectTags = useMemo(() => getTopProjectTags(projects), [projects]);

  const filteredProjects = useMemo(() => sortProjects(
    projects.filter((project) => {
      if (languageFilter !== 'all' && project.language !== languageFilter) {
        return false;
      }
      if (!isWithinPublishWindow(project, publishWindow)) {
        return false;
      }
      if (activeTag && !(project.community?.tags || []).some((tag) => `${tag}`.trim().toLowerCase() === activeTag)) {
        return false;
      }
      return true;
    }),
    projectSortBy
  ), [activeTag, languageFilter, projectSortBy, projects, publishWindow]);

  const filteredComponents = useMemo(() => sortComponents(components, componentSortBy), [components, componentSortBy]);

  const projectStats = useMemo(() => {
    const dominantLanguage = Object.entries(projects.reduce((result, project) => {
      const key = project.language || 'vanilla';
      result[key] = (result[key] || 0) + 1;
      return result;
    }, {})).sort(([, leftCount], [, rightCount]) => rightCount - leftCount)[0]?.[0] || 'vanilla';

    return {
      total: filteredProjects.length,
      topLanguage: getRoomLanguageLabel(dominantLanguage),
      totalLikes: filteredProjects.reduce((sum, project) => sum + (project.community?.likeCount || 0), 0),
    };
  }, [filteredProjects, projects]);

  const componentStats = useMemo(() => ({
    total: filteredComponents.length,
    totalViews: filteredComponents.reduce((sum, component) => sum + (component.component?.viewCount || 0), 0),
    totalFavorites: filteredComponents.reduce((sum, component) => sum + (component.component?.likeCount || 0), 0),
  }), [filteredComponents]);

  const openSubmitModal = async () => {
    if (!user?.id) {
      toast.error('Sign in to publish community components.');
      return;
    }

    setIsSubmitModalOpen(true);
    setIsRoomsLoading(true);

    try {
      const data = await getUserRooms(user.id);
      const rooms = data.rooms || [];
      setMyRooms(rooms);

      const listedRoom = rooms.find((room) => room.community?.component?.isListed) || rooms[0];
      if (listedRoom) {
        setComponentForm({
          roomId: listedRoom.roomId,
          summary: listedRoom.community?.component?.summary || listedRoom.community?.description || '',
          category: listedRoom.community?.component?.category || 'ui',
          framework: listedRoom.community?.component?.framework || listedRoom.language || 'react',
          difficulty: listedRoom.community?.component?.difficulty || 'starter',
          installCommand: listedRoom.community?.component?.installCommand || 'npm install',
          usageExample: listedRoom.community?.component?.usageExample || '',
          features: (listedRoom.community?.component?.features || []).join(', '),
          dependencies: (listedRoom.community?.component?.dependencies || []).join(', '),
          repositoryUrl: listedRoom.community?.component?.repositoryUrl || '',
          demoUrl: listedRoom.community?.component?.demoUrl || '',
          docsUrl: listedRoom.community?.component?.docsUrl || '',
        });
      } else {
        setComponentForm(emptyComponentForm);
      }
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to load your rooms.');
    } finally {
      setIsRoomsLoading(false);
    }
  };

  const syncProject = (nextProject) => {
    setProjects((current) => current.map((project) => (
      project.roomId === nextProject.roomId ? nextProject : project
    )));
  };

  const syncComponent = (nextComponent) => {
    setComponents((current) => {
      const index = current.findIndex((item) => item.roomId === nextComponent.roomId);
      if (index === -1) {
        return [nextComponent, ...current];
      }

      return current.map((item) => (item.roomId === nextComponent.roomId ? nextComponent : item));
    });
  };

  const toggleProjectLike = async (project) => {
    if (!user?.id) {
      toast.error('Sign in to like community projects.');
      return;
    }

    setPendingProjectLikeId(project.roomId);
    try {
      const data = await toggleCommunityProjectLike(project.roomId);
      if (data.project) {
        syncProject(data.project);
      }
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to update like.');
    } finally {
      setPendingProjectLikeId(null);
    }
  };

  const toggleComponentLike = async (component) => {
    if (!user?.id) {
      toast.error('Sign in to save community components.');
      return;
    }

    setPendingComponentLikeId(component.roomId);
    try {
      const data = await toggleCommunityComponentLike(component.roomId);
      if (data.component) {
        syncComponent(data.component);
      }
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to update component like.');
    } finally {
      setPendingComponentLikeId(null);
    }
  };

  const selectedRoom = myRooms.find((room) => room.roomId === componentForm.roomId) || null;

  const handleRoomSelection = (roomId) => {
    const room = myRooms.find((item) => item.roomId === roomId);
    if (!room) {
      setComponentForm((current) => ({ ...current, roomId }));
      return;
    }

    setComponentForm({
      roomId: room.roomId,
      summary: room.community?.component?.summary || room.community?.description || '',
      category: room.community?.component?.category || 'ui',
      framework: room.community?.component?.framework || room.language || 'react',
      difficulty: room.community?.component?.difficulty || 'starter',
      installCommand: room.community?.component?.installCommand || 'npm install',
      usageExample: room.community?.component?.usageExample || '',
      features: (room.community?.component?.features || []).join(', '),
      dependencies: (room.community?.component?.dependencies || []).join(', '),
      repositoryUrl: room.community?.component?.repositoryUrl || '',
      demoUrl: room.community?.component?.demoUrl || '',
      docsUrl: room.community?.component?.docsUrl || '',
    });
  };

  const submitComponent = async (event) => {
    event.preventDefault();

    if (!componentForm.roomId) {
      toast.error('Choose a room to publish as a component.');
      return;
    }

    setIsPublishingComponent(true);

    try {
      const payload = {
        isListed: true,
        summary: componentForm.summary,
        category: componentForm.category,
        framework: componentForm.framework,
        difficulty: componentForm.difficulty,
        installCommand: componentForm.installCommand,
        usageExample: componentForm.usageExample,
        features: componentForm.features.split(',').map((item) => item.trim()).filter(Boolean),
        dependencies: componentForm.dependencies.split(',').map((item) => item.trim()).filter(Boolean),
        repositoryUrl: componentForm.repositoryUrl,
        demoUrl: componentForm.demoUrl,
        docsUrl: componentForm.docsUrl,
      };

      const data = await updateCommunityComponent(componentForm.roomId, payload);
      if (data.component) {
        syncComponent(data.component);
      }

      setMyRooms((current) => current.map((room) => (
        room.roomId === componentForm.roomId
          ? {
            ...room,
            community: {
              ...room.community,
              component: data.room?.community?.component || room.community?.component,
            },
          }
          : room
      )));

      toast.success(data.component?.component?.code
        ? `Component published. Install it with: npx kodikos add ${data.component.component.code}`
        : (data.message || 'Component published.'), { duration: 6000 });
      setIsSubmitModalOpen(false);
      setActiveView('components');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to publish component.');
    } finally {
      setIsPublishingComponent(false);
    }
  };

  const hasProjectFilters = languageFilter !== 'all' || publishWindow !== 'all' || projectSortBy !== 'newest' || Boolean(activeTag);
  const hasComponentFilters = componentCategory !== 'all' || componentFramework !== 'all' || componentDifficulty !== 'all' || componentSortBy !== 'newest';

  return (
    <WorkspaceLayout active="community">
    <div className="communityPage communityHubPage">
      <header className="communityTopbar">
        <button type="button" className="btn-outline communityBackBtn" onClick={() => navigate('/dashboard')}>
          <ArrowLeft size={16} /> Back To Dashboard
        </button>

        <div className="communitySearch">
          <Search size={18} />
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={activeView === 'components' ? 'Search components, categories, dependencies...' : 'Search projects, tags, creators...'}
          />
        </div>
      </header>

      <section className="communityHero communityHubHero">
        <div>
          <p className="communityEyebrow">Community</p>
          <h1>Open source building blocks for the Kodikos community.</h1>
          <p>
            A motion.dev-inspired catalog for reusable components, plus the full community project gallery for complete room experiments.
          </p>

          <div className="communityModeTabs">
            <button
              type="button"
              className={`communityModeTab ${activeView === 'components' ? 'active' : ''}`}
              onClick={() => setActiveView('components')}
            >
              <Blocks size={16} /> Components
            </button>
            <button
              type="button"
              className={`communityModeTab ${activeView === 'projects' ? 'active' : ''}`}
              onClick={() => setActiveView('projects')}
            >
              <Compass size={16} /> Projects
            </button>
          </div>
        </div>

        <div className="communityHeroStats communityHeroStatsWide">
          {activeView === 'components' ? (
            <>
              <article>
                <span>Open Source Components</span>
                <strong>{componentStats.total}</strong>
              </article>
              <article>
                <span>Total Views</span>
                <strong>{formatCount(componentStats.totalViews)}</strong>
              </article>
              <article>
                <span>Community Saves</span>
                <strong>{formatCount(componentStats.totalFavorites)}</strong>
              </article>
            </>
          ) : (
            <>
              <article>
                <span>Visible Projects</span>
                <strong>{projectStats.total}</strong>
              </article>
              <article>
                <span>Popular Stack</span>
                <strong>{projectStats.topLanguage}</strong>
              </article>
              <article>
                <span>Total Likes</span>
                <strong>{formatCount(projectStats.totalLikes)}</strong>
              </article>
            </>
          )}
        </div>
      </section>

      <section className="communityShelf communityComponentShelf">
        <div className="communityControls">
          <div className="communityControlsHead">
            <div>
              <strong>{activeView === 'components' ? 'Component Catalog' : 'Project Gallery'}</strong>
              <span>
                {activeView === 'components'
                  ? 'Filter reusable cards, heroes, forms, dashboards, and interaction pieces.'
                  : 'Browse full rooms published by the community.'}
              </span>
            </div>

            <div className="communityActionsRow">
              {activeView === 'components' && (
                <button type="button" className="btn-primary communityPublishBtn" onClick={openSubmitModal}>
                  <Plus size={16} /> Submit Component
                </button>
              )}

              <button type="button" className="communityFilterToggle" onClick={() => setShowFilters((current) => !current)}>
                <SlidersHorizontal size={16} />
                Filters
                <ChevronDown size={16} />
              </button>
            </div>
          </div>

          {showFilters && (
            <div className="communityControlsRow">
              {activeView === 'components' ? (
                <>
                  <label className="communityControlField">
                    <span>Category</span>
                    <select value={componentCategory} onChange={(event) => setComponentCategory(event.target.value)}>
                      {COMPONENT_CATEGORY_FILTERS.map((value) => (
                        <option key={value} value={value}>{value === 'all' ? 'All categories' : value}</option>
                      ))}
                    </select>
                  </label>
                  <label className="communityControlField">
                    <span>Framework</span>
                    <select value={componentFramework} onChange={(event) => setComponentFramework(event.target.value)}>
                      {COMPONENT_FRAMEWORK_FILTERS.map((value) => (
                        <option key={value} value={value}>{value === 'all' ? 'All frameworks' : value}</option>
                      ))}
                    </select>
                  </label>
                  <label className="communityControlField">
                    <span>Difficulty</span>
                    <select value={componentDifficulty} onChange={(event) => setComponentDifficulty(event.target.value)}>
                      {COMPONENT_DIFFICULTY_FILTERS.map((value) => (
                        <option key={value} value={value}>{value === 'all' ? 'All levels' : value}</option>
                      ))}
                    </select>
                  </label>
                  <label className="communityControlField">
                    <span>Sort</span>
                    <select value={componentSortBy} onChange={(event) => setComponentSortBy(event.target.value)}>
                      <option value="newest">Newest</option>
                      <option value="most-liked">Most liked</option>
                      <option value="most-viewed">Most viewed</option>
                      <option value="title">Title</option>
                    </select>
                  </label>
                </>
              ) : (
                <>
                  <label className="communityControlField">
                    <span>Language</span>
                    <select value={languageFilter} onChange={(event) => setLanguageFilter(event.target.value)}>
                      {PROJECT_LANGUAGE_FILTERS.map((value) => (
                        <option key={value} value={value}>{value === 'all' ? 'All languages' : getRoomLanguageLabel(value)}</option>
                      ))}
                    </select>
                  </label>
                  <label className="communityControlField">
                    <span>Published</span>
                    <select value={publishWindow} onChange={(event) => setPublishWindow(event.target.value)}>
                      <option value="all">All time</option>
                      <option value="7d">Last 7 days</option>
                      <option value="30d">Last 30 days</option>
                      <option value="365d">Last year</option>
                    </select>
                  </label>
                  <label className="communityControlField">
                    <span>Sort</span>
                    <select value={projectSortBy} onChange={(event) => setProjectSortBy(event.target.value)}>
                      <option value="newest">Newest</option>
                      <option value="oldest">Oldest</option>
                      <option value="most-liked">Most liked</option>
                      <option value="most-viewed">Most viewed</option>
                      <option value="title">Title</option>
                    </select>
                  </label>
                </>
              )}
            </div>
          )}

          {activeView === 'projects' && topProjectTags.length > 0 && (
            <div className="communityTagFilters">
              {topProjectTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`communityTagFilter ${activeTag === tag ? 'active' : ''}`}
                  onClick={() => setActiveTag((current) => (current === tag ? '' : tag))}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}

          {(activeView === 'components' ? hasComponentFilters : hasProjectFilters) && (
            <button
              type="button"
              className="communityClearFilters"
              onClick={() => {
                if (activeView === 'components') {
                  setComponentCategory('all');
                  setComponentFramework('all');
                  setComponentDifficulty('all');
                  setComponentSortBy('newest');
                } else {
                  setLanguageFilter('all');
                  setPublishWindow('all');
                  setProjectSortBy('newest');
                  setActiveTag('');
                }
              }}
            >
              <X size={14} /> Clear Filters
            </button>
          )}
        </div>

        {activeView === 'components' ? (
          <>
            <div className="communityShelfHead">
              <div>
                <h2>Reusable Component Library</h2>
                <span>{filteredComponents.length} reusable entries ready to inspect, remix, and open in Kodikos.</span>
              </div>
              <div className="communityShelfBadges">
                <span><Grid2x2 size={14} /> Motion-style catalog</span>
                <span><Sparkles size={14} /> Community maintained</span>
              </div>
            </div>

            {isComponentsLoading ? (
              <div className="emptyDashboardState communityEmptyState">Loading components...</div>
            ) : filteredComponents.length ? (
              <div className="communityComponentGrid">
                {filteredComponents.map((component) => (
                  <article key={component.roomId} className="communityComponentCard">
                    <button
                      type="button"
                      className="communityComponentPreview"
                      onClick={() => navigate(`/community/components/${component.roomId}`)}
                    >
                      <iframe
                        title={`${component.title} preview`}
                        srcDoc={getCommunityPreviewSrcDoc(component)}
                        sandbox="allow-scripts"
                      />
                      <div className="communityPreviewOverlay">
                        <span>Open component detail</span>
                      </div>
                    </button>

                    <div className="communityComponentBody">
                      <div className="communityComponentTopline">
                        <span className="communityComponentBadge">{component.component?.category || 'ui'}</span>
                        <button
                          type="button"
                          className={`communityLikeBtn ${component.component?.isLikedByViewer ? 'active' : ''}`}
                          onClick={() => toggleComponentLike(component)}
                          disabled={pendingComponentLikeId === component.roomId}
                        >
                          <Heart size={16} fill={component.component?.isLikedByViewer ? 'currentColor' : 'none'} />
                          {formatCount(component.component?.likeCount)}
                        </button>
                      </div>

                      <h3>{component.title}</h3>
                      <p>{component.component?.summary || 'A reusable community-made building block for Kodikos.'}</p>

                      <div className="communityMetaRow">
                        <span>{component.ownerProfile?.name || 'Kodikos Creator'}</span>
                        <span><Eye size={14} /> {formatCount(component.component?.viewCount)}</span>
                        <span>{component.component?.framework || component.language}</span>
                      </div>

                      <div className="communityComponentMetaPills">
                        {component.component?.code ? (
                          <span title={component.component.kodikosCommand}>{component.component.code}</span>
                        ) : null}
                        <span>{component.component?.difficulty || 'starter'}</span>
                        {(component.component?.dependencies || []).slice(0, 2).map((dependency) => (
                          <span key={`${component.roomId}-${dependency}`}>{dependency}</span>
                        ))}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="emptyDashboardState communityEmptyState">
                <h4>No components match the current filters.</h4>
                <p>Try a broader search or publish the first component from one of your rooms.</p>
                <button type="button" className="btn-primary" onClick={openSubmitModal}>
                  <Plus size={16} /> Submit Component
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="communityShelfHead">
              <div>
                <h2>Published Community Projects</h2>
                <span>{filteredProjects.length} full rooms from builders across Kodikos.</span>
              </div>
              <div className="communityShelfBadges">
                <span><Compass size={14} /> Full experiences</span>
                <span><Sparkles size={14} /> Remix-ready</span>
              </div>
            </div>

            {isProjectsLoading ? (
              <div className="emptyDashboardState communityEmptyState">Loading projects...</div>
            ) : filteredProjects.length ? (
              <div className="communityGrid">
                {filteredProjects.map((project) => (
                  <article key={project.roomId} className="communityCard">
                    <button type="button" className="communityPreviewShell" onClick={() => navigate(`/community/${project.roomId}`)}>
                      <iframe
                        title={`${project.title} preview`}
                        srcDoc={getCommunityPreviewSrcDoc(project)}
                        sandbox="allow-scripts"
                      />
                      <div className="communityPreviewOverlay">
                        <span>Open project</span>
                      </div>
                    </button>

                    <div className="communityCardBody">
                      <div className="communityCardTopline">
                        <span className={`roomLanguagePill ${project.language}`}>
                          {getRoomLanguageLabel(project.language)}
                        </span>

                        <button
                          type="button"
                          className={`communityLikeBtn ${project.community?.isLikedByViewer ? 'active' : ''}`}
                          onClick={() => toggleProjectLike(project)}
                          disabled={pendingProjectLikeId === project.roomId}
                        >
                          <Heart size={16} fill={project.community?.isLikedByViewer ? 'currentColor' : 'none'} />
                          {formatCount(project.community?.likeCount)}
                        </button>
                      </div>

                      <h3>{project.title}</h3>
                      <p>{project.community?.description || 'Published from Kodikos Community.'}</p>

                      <div className="communityMetaRow">
                        <span>{project.ownerProfile?.name || 'Kodikos Creator'}</span>
                        <span><Eye size={14} /> {formatCount(project.community?.viewCount)}</span>
                        <span>{formatPublishDate(project.community?.publishedAt || project.createdAt)}</span>
                      </div>

                      <div className="communityTags">
                        {(project.community?.tags || []).slice(0, 4).map((tag) => (
                          <span key={`${project.roomId}-${tag}`}>#{tag}</span>
                        ))}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="emptyDashboardState communityEmptyState">
                <h4>No projects match the current filters.</h4>
                <p>Try clearing filters or publish a room from your dashboard first.</p>
              </div>
            )}
          </>
        )}
      </section>

      {isSubmitModalOpen && (
        <div className="communityModal">
          <div className="communitySubmitModalCard">
            <div className="communitySubmitModalHead">
              <div>
                <p className="communityEyebrow">Community Components</p>
                <h3>Publish an open source component</h3>
              </div>
              <button type="button" className="communityModalClose" onClick={() => setIsSubmitModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            {isRoomsLoading ? (
              <div className="emptyDashboardState communityEmptyState">Loading your rooms...</div>
            ) : myRooms.length ? (
              <form className="communitySubmitForm" onSubmit={submitComponent}>
                <label className="communityFormField">
                  <span>Source room</span>
                  <select value={componentForm.roomId} onChange={(event) => handleRoomSelection(event.target.value)}>
                    {myRooms.map((room) => (
                      <option key={room.roomId} value={room.roomId}>{room.title}</option>
                    ))}
                  </select>
                </label>

                <div className="communitySubmitRoomHint">
                  <strong>{selectedRoom?.title || 'Choose a room'}</strong>
                  <span>{selectedRoom ? getRoomLanguageLabel(selectedRoom.language) : 'Pick the room that contains the component code.'}</span>
                </div>

                <label className="communityFormField">
                  <span>Summary</span>
                  <textarea
                    value={componentForm.summary}
                    onChange={(event) => setComponentForm((current) => ({ ...current, summary: event.target.value }))}
                    placeholder="Explain what this component does and why someone would reuse it."
                    rows={3}
                  />
                </label>

                <div className="communitySubmitGrid">
                  <label className="communityFormField">
                    <span>Category</span>
                    <select value={componentForm.category} onChange={(event) => setComponentForm((current) => ({ ...current, category: event.target.value }))}>
                      {COMPONENT_CATEGORY_FILTERS.filter((value) => value !== 'all').map((value) => (
                        <option key={value} value={value}>{value}</option>
                      ))}
                    </select>
                  </label>

                  <label className="communityFormField">
                    <span>Framework</span>
                    <select value={componentForm.framework} onChange={(event) => setComponentForm((current) => ({ ...current, framework: event.target.value }))}>
                      {COMPONENT_FRAMEWORK_FILTERS.filter((value) => value !== 'all').map((value) => (
                        <option key={value} value={value}>{value}</option>
                      ))}
                    </select>
                  </label>

                  <label className="communityFormField">
                    <span>Difficulty</span>
                    <select value={componentForm.difficulty} onChange={(event) => setComponentForm((current) => ({ ...current, difficulty: event.target.value }))}>
                      {COMPONENT_DIFFICULTY_FILTERS.filter((value) => value !== 'all').map((value) => (
                        <option key={value} value={value}>{value}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="communityFormField">
                  <span>Install command</span>
                  <input
                    type="text"
                    value={componentForm.installCommand}
                    onChange={(event) => setComponentForm((current) => ({ ...current, installCommand: event.target.value }))}
                    placeholder="npm install @your/package"
                  />
                </label>

                <label className="communityFormField">
                  <span>Usage example</span>
                  <textarea
                    value={componentForm.usageExample}
                    onChange={(event) => setComponentForm((current) => ({ ...current, usageExample: event.target.value }))}
                    placeholder="<FloatingDock items={links} />"
                    rows={5}
                  />
                </label>

                <div className="communitySubmitGrid">
                  <label className="communityFormField">
                    <span>Features</span>
                    <input
                      type="text"
                      value={componentForm.features}
                      onChange={(event) => setComponentForm((current) => ({ ...current, features: event.target.value }))}
                      placeholder="animated, responsive, keyboard support"
                    />
                  </label>

                  <label className="communityFormField">
                    <span>Dependencies</span>
                    <input
                      type="text"
                      value={componentForm.dependencies}
                      onChange={(event) => setComponentForm((current) => ({ ...current, dependencies: event.target.value }))}
                      placeholder="framer-motion, lucide-react"
                    />
                  </label>
                </div>

                <div className="communitySubmitGrid">
                  <label className="communityFormField">
                    <span>Repository URL</span>
                    <input
                      type="url"
                      value={componentForm.repositoryUrl}
                      onChange={(event) => setComponentForm((current) => ({ ...current, repositoryUrl: event.target.value }))}
                      placeholder="https://github.com/..."
                    />
                  </label>

                  <label className="communityFormField">
                    <span>Demo URL</span>
                    <input
                      type="url"
                      value={componentForm.demoUrl}
                      onChange={(event) => setComponentForm((current) => ({ ...current, demoUrl: event.target.value }))}
                      placeholder="https://your-demo.com"
                    />
                  </label>

                  <label className="communityFormField">
                    <span>Docs URL</span>
                    <input
                      type="url"
                      value={componentForm.docsUrl}
                      onChange={(event) => setComponentForm((current) => ({ ...current, docsUrl: event.target.value }))}
                      placeholder="https://docs.your-component.com"
                    />
                  </label>
                </div>

                <div className="communitySubmitActions">
                  <button type="button" className="btn-outline" onClick={() => setIsSubmitModalOpen(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary" disabled={isPublishingComponent}>
                    {isPublishingComponent ? 'Publishing...' : 'Publish Component'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="emptyDashboardState communityEmptyState">
                <h4>You do not have any rooms yet.</h4>
                <p>Create a room first, then publish it here as a reusable community component.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
    </WorkspaceLayout>
  );
};

export default CommunityPage;
