import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Copy, Eye, ExternalLink, Heart, Sparkles } from '../icons';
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
  const [copied, setCopied] = useState(false);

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

  const kodikosCommand = component?.component?.kodikosCommand || '';

  const copyKodikosCommand = async () => {
    // Falls back to a hidden textarea where the Clipboard API is blocked.
    const copyWithTextarea = () => {
      const area = document.createElement('textarea');
      area.value = kodikosCommand;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(area);
      if (!ok) throw new Error('copy failed');
    };

    try {
      try {
        await navigator.clipboard.writeText(kodikosCommand);
      } catch (clipboardError) {
        copyWithTextarea();
      }
      setCopied(true);
      toast.success('Install command copied.');
      setTimeout(() => setCopied(false), 1800);
    } catch (error) {
      toast.error('Unable to copy. Select the command and copy it instead.');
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
            <strong>Add to your project</strong>
            {kodikosCommand ? (
              <div className="communityInstallRow">
                <code>{kodikosCommand}</code>
                <button
                  type="button"
                  className="communityInstallCopy"
                  onClick={copyKodikosCommand}
                  aria-label="Copy install command"
                  title="Copy install command"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </div>
            ) : (
              <code>Install code coming soon</code>
            )}
            {component.component?.code ? (
              <span>Code: <b>{component.component.code}</b></span>
            ) : null}
            {component.component?.installCommand ? (
              <>
                <strong>Dependencies</strong>
                <code>{component.component.installCommand}</code>
              </>
            ) : null}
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
