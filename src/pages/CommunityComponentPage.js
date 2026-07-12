import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Eye, ExternalLink, Heart, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import {
  getCommunityComponentDetail,
  toggleCommunityComponentLike,
} from '../utils/communityApi';
import { getCommunityPreviewSrcDoc } from '../utils/communityPreview';
import { getRoomLanguageLabel, getRoomRoute } from '../utils/roomLanguage';

const formatCount = (value) => new Intl.NumberFormat('en-US', { notation: 'compact' }).format(value || 0);

const CommunityComponentPage = () => {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [component, setComponent] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLiking, setIsLiking] = useState(false);

  useEffect(() => {
    const loadComponent = async () => {
      setIsLoading(true);
      try {
        const data = await getCommunityComponentDetail(roomId);
        setComponent(data.component || null);
      } catch (error) {
        toast.error(error.response?.data?.message || 'Unable to open the community component.');
        navigate('/community');
      } finally {
        setIsLoading(false);
      }
    };

    loadComponent();
  }, [navigate, roomId]);

  const previewDoc = useMemo(
    () => (component ? getCommunityPreviewSrcDoc(component) : ''),
    [component]
  );

  const toggleLike = async () => {
    if (!user?.id) {
      toast.error('Sign in to save community components.');
      return;
    }

    setIsLiking(true);
    try {
      const data = await toggleCommunityComponentLike(roomId);
      if (data.component) {
        setComponent(data.component);
      }
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to update component like.');
    } finally {
      setIsLiking(false);
    }
  };

  if (isLoading) {
    return (
      <div className="communityProjectPage">
        <div className="communityProjectShell">
          <div className="emptyDashboardState">Loading component...</div>
        </div>
      </div>
    );
  }

  if (!component) {
    return null;
  }

  return (
    <div className="communityProjectPage communityComponentDetailPage">
      <div className="communityProjectShell">
        <header className="communityProjectTopbar">
          <button type="button" className="btn-outline communityBackBtn" onClick={() => navigate('/community')}>
            <ArrowLeft size={16} /> Back To Community
          </button>

          <div className="communityProjectActions">
            <button type="button" className="btn-outline" onClick={toggleLike} disabled={isLiking}>
              <Heart size={16} fill={component.component?.isLikedByViewer ? 'currentColor' : 'none'} />
              {component.component?.isLikedByViewer ? 'Saved' : 'Save'} {formatCount(component.component?.likeCount)}
            </button>
            <button type="button" className="btn-outline" onClick={() => navigate(getRoomRoute(component.language, component.roomId))}>
              <ExternalLink size={16} /> Open Source Room
            </button>
          </div>
        </header>

        <section className="communityProjectHero communityComponentDetailHero">
          <div>
            <p className="communityEyebrow">Open Source Component</p>
            <h1>{component.title}</h1>
            <p>{component.component?.summary || 'A reusable community-made component published from Kodikos.'}</p>

            <div className="communityMetaRow">
              <span>{component.ownerProfile?.name || 'Kodikos Creator'}</span>
              <span><Eye size={14} /> {formatCount(component.component?.viewCount)}</span>
              <span>{component.component?.framework || getRoomLanguageLabel(component.language)}</span>
              <span>{component.component?.difficulty || 'starter'}</span>
            </div>

            <div className="communityTags">
              <span>#{component.component?.category || 'ui'}</span>
              {(component.component?.dependencies || []).map((dependency) => (
                <span key={`${component.roomId}-${dependency}`}>{dependency}</span>
              ))}
            </div>
          </div>

          <aside className="communityComponentSpecCard">
            <strong>Install</strong>
            <code>{component.component?.installCommand || 'npm install'}</code>
            <span>{getRoomLanguageLabel(component.language)}</span>
          </aside>
        </section>

        <section className="communityProjectStage">
          <div className="communityProjectPreviewCard communityComponentPreviewCard">
            <iframe
              title={`${component.title} preview`}
              srcDoc={previewDoc}
              sandbox="allow-scripts"
            />
          </div>
        </section>

        <section className="communityProjectContent">
          <div className="communityThreadColumn">
            <article className="communityAboutCard">
              <h2>Usage</h2>
              <pre className="communityEmbedSnippet">{component.component?.usageExample || 'Usage example not provided yet.'}</pre>
            </article>

            <article className="communityAboutCard">
              <h2>Why people use it</h2>
              <div className="communityFeatureGrid">
                {(component.component?.features || []).length ? (component.component?.features || []).map((feature) => (
                  <div key={`${component.roomId}-${feature}`} className="communityFeatureTile">
                    <Sparkles size={16} />
                    <span>{feature}</span>
                  </div>
                )) : (
                  <p>No feature notes were added yet.</p>
                )}
              </div>
            </article>
          </div>

          <aside className="communitySidebarColumn">
            <article className="communityInfoCard">
              <h3>Component Schema</h3>
              <div className="communityInfoList">
                <span>Category: {component.component?.category || 'ui'}</span>
                <span>Framework: {component.component?.framework || component.language}</span>
                <span>Difficulty: {component.component?.difficulty || 'starter'}</span>
                <span>Published: {component.component?.publishedAt ? new Date(component.component.publishedAt).toLocaleDateString('en-US') : 'Unknown'}</span>
              </div>
            </article>

            <article className="communityInfoCard">
              <h3>Links</h3>
              <div className="communitySidebarActions communitySidebarLinks">
                {component.component?.repositoryUrl ? (
                  <a className="btn-outline" href={component.component.repositoryUrl} target="_blank" rel="noreferrer">Repository</a>
                ) : null}
                {component.component?.demoUrl ? (
                  <a className="btn-outline" href={component.component.demoUrl} target="_blank" rel="noreferrer">Live Demo</a>
                ) : null}
                {component.component?.docsUrl ? (
                  <a className="btn-outline" href={component.component.docsUrl} target="_blank" rel="noreferrer">Docs</a>
                ) : null}
              </div>
            </article>
          </aside>
        </section>
      </div>
    </div>
  );
};

export default CommunityComponentPage;
