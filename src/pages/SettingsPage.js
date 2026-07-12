import React, { useEffect, useState } from 'react';
import { ArrowLeft, LockKeyhole, Save, UserRound, Eye, EyeOff } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  updatePassword as updatePasswordRequest,
  updateProfile as updateProfileRequest,
} from '../utils/accountApi';
import { useAuth } from '../context/AuthContext';
import WorkspaceLayout from '../components/WorkspaceLayout';

const SettingsPage = () => {
  const navigate = useNavigate();
  const { user, updateUser } = useAuth();
  
  // Navigation & Tab state
  const [activeTab, setActiveTab] = useState('profile');
  
  // Profile form state
  const [profileForm, setProfileForm] = useState({
    name: user?.name || '',
  });
  
  // Password form state
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  
  // Loading states
  const [isProfileSaving, setIsProfileSaving] = useState(false);
  const [isPasswordSaving, setIsPasswordSaving] = useState(false);
  
  // Password visibility states
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  useEffect(() => {
    setProfileForm({ name: user?.name || '' });
  }, [user?.name]);

  const handleProfileChange = (event) => {
    const { name, value } = event.target;
    setProfileForm((current) => ({ ...current, [name]: value }));
  };

  const handlePasswordChange = (event) => {
    const { name, value } = event.target;
    setPasswordForm((current) => ({ ...current, [name]: value }));
  };

  const submitProfileUpdate = async (event) => {
    event.preventDefault();

    if (!profileForm.name.trim()) {
      toast.error('Username is required.');
      return;
    }

    setIsProfileSaving(true);

    try {
      const data = await updateProfileRequest({
        name: profileForm.name.trim(),
        email: user?.email || '',
        phone: user?.phone || '',
      });
      updateUser(data.user);
      setProfileForm({ name: data.user?.name || '' });
      toast.success('Username updated.');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to update username.');
    } finally {
      setIsProfileSaving(false);
    }
  };

  const submitPasswordUpdate = async (event) => {
    event.preventDefault();

    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      toast.error('New password and confirm password must match.');
      return;
    }

    setIsPasswordSaving(true);

    try {
      await updatePasswordRequest({
        currentPassword: passwordForm.currentPassword,
        newPassword: passwordForm.newPassword,
      });
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      toast.success('Password updated.');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to update password.');
    } finally {
      setIsPasswordSaving(false);
    }
  };

  return (
    <WorkspaceLayout active="settings">
    <div className="workspaceStandalonePage">
      <div className="workspaceStandaloneShell">
        <header className="workspaceStandaloneTopbar">
          <button type="button" className="btn-outline workspaceBackBtn" onClick={() => navigate('/dashboard')}>
            <ArrowLeft size={16} /> Back To Dashboard
          </button>
        </header>

        <div className="settingsPageHead">
          <p className="settingsPageEyebrow">Account</p>
          <h1>Settings</h1>
          <p className="settingsPageSub">Manage your profile and keep your account secure.</p>
        </div>

        <section className="settingsLayoutContainer">
          {/* Left Column: Settings Sidebar Navigation */}
          <aside className="settingsNavigation">
            <div className="settingsIdentity">
              <div className="settingsIdentityAvatar">{user?.name?.[0]?.toUpperCase() || 'K'}</div>
              <div className="settingsIdentityMeta">
                <strong>{user?.name || 'Kodikos user'}</strong>
                <span>{user?.email}</span>
              </div>
            </div>
            
            <div className="settingsNavList">
              <button
                type="button"
                className={`settingsNavButton ${activeTab === 'profile' ? 'active' : ''}`}
                onClick={() => setActiveTab('profile')}
              >
                <UserRound size={18} />
                <span>Profile</span>
              </button>
              
              <button
                type="button"
                className={`settingsNavButton ${activeTab === 'security' ? 'active' : ''}`}
                onClick={() => setActiveTab('security')}
              >
                <LockKeyhole size={18} />
                <span>Security</span>
              </button>
            </div>
            
            <div className="settingsNavFooter">
              <span className="badge-verified">Verified Account</span>
            </div>
          </aside>

          {/* Right Column: Settings Form Panels */}
          <div className="settingsPanelContent">
            {activeTab === 'profile' && (
              <article className="settingsPanelCard">
                <div className="settingsPanelHeader">
                  <div className="settingsPanelIcon profileIcon">
                    <UserRound size={22} />
                  </div>
                  <div>
                    <h4>Profile Settings</h4>
                    <p>Update the username shown across your workspace.</p>
                  </div>
                </div>

                <div className="profileAvatarSection">
                  <div className="profileAvatarLarge">
                    {user?.name?.[0]?.toUpperCase() || 'K'}
                  </div>
                  <div className="profileAvatarMeta">
                    <h5>Account Email</h5>
                    <p>{user?.email}</p>
                    <span className="badge-verified">Verified Account</span>
                  </div>
                </div>

                <form className="settingsForm workspaceSettingsForm" onSubmit={submitProfileUpdate}>
                  <div className="formGroup">
                    <label className="fieldLabel">
                      <span className="fieldTitle">Username</span>
                      <input
                        className="workspaceFieldInput"
                        type="text"
                        name="name"
                        value={profileForm.name}
                        onChange={handleProfileChange}
                        placeholder="Your username"
                        minLength={2}
                        maxLength={80}
                        required
                      />
                    </label>
                    <p className="fieldDescription">
                      This name appears in rooms, the dashboard, and shared spaces. Other members can see this name.
                    </p>
                  </div>

                  <button type="submit" className="btn-primary settingsSubmitBtn workspaceSettingsSubmitBtn" disabled={isProfileSaving}>
                    <Save size={16} /> {isProfileSaving ? 'Updating Username...' : 'Update Username'}
                  </button>
                </form>
              </article>
            )}

            {activeTab === 'security' && (
              <article className="settingsPanelCard">
                <div className="settingsPanelHeader">
                  <div className="settingsPanelIcon securityIcon">
                    <LockKeyhole size={22} />
                  </div>
                  <div>
                    <h4>Security Settings</h4>
                    <p>Change your password and keep your account protected.</p>
                  </div>
                </div>

                <form className="settingsForm workspaceSettingsForm" onSubmit={submitPasswordUpdate}>
                  <div className="formGroup">
                    <label className="fieldLabel">
                      <span className="fieldTitle">Current Password</span>
                      <div className="passwordInputWrapper">
                        <input
                          className="workspaceFieldInput passwordFieldInput"
                          type={showCurrentPassword ? 'text' : 'password'}
                          name="currentPassword"
                          value={passwordForm.currentPassword}
                          onChange={handlePasswordChange}
                          placeholder="Current password"
                          required
                          autocomplete="current-password"
                        />
                        <button
                          type="button"
                          className="passwordToggleBtn"
                          onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                          aria-label={showCurrentPassword ? 'Hide password' : 'Show password'}
                        >
                          {showCurrentPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    </label>
                  </div>

                  <div className="formGroup">
                    <label className="fieldLabel">
                      <span className="fieldTitle">New Password</span>
                      <div className="passwordInputWrapper">
                        <input
                          className="workspaceFieldInput passwordFieldInput"
                          type={showNewPassword ? 'text' : 'password'}
                          name="newPassword"
                          value={passwordForm.newPassword}
                          onChange={handlePasswordChange}
                          placeholder="New password"
                          required
                          minLength={6}
                          autocomplete="new-password"
                        />
                        <button
                          type="button"
                          className="passwordToggleBtn"
                          onClick={() => setShowNewPassword(!showNewPassword)}
                          aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                        >
                          {showNewPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    </label>
                    <p className="fieldDescription">Use at least 6 characters for a stronger password.</p>
                  </div>

                  <div className="formGroup">
                    <label className="fieldLabel">
                      <span className="fieldTitle">Confirm New Password</span>
                      <div className="passwordInputWrapper">
                        <input
                          className="workspaceFieldInput passwordFieldInput"
                          type={showConfirmPassword ? 'text' : 'password'}
                          name="confirmPassword"
                          value={passwordForm.confirmPassword}
                          onChange={handlePasswordChange}
                          placeholder="Confirm new password"
                          required
                          minLength={6}
                          autocomplete="new-password"
                        />
                        <button
                          type="button"
                          className="passwordToggleBtn"
                          onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                          aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                        >
                          {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    </label>
                  </div>

                  <button type="submit" className="btn-primary settingsSubmitBtn workspaceSettingsSubmitBtn" disabled={isPasswordSaving}>
                    <Save size={16} /> {isPasswordSaving ? 'Updating Password...' : 'Update Password'}
                  </button>
                </form>
              </article>
            )}
          </div>
        </section>
      </div>
    </div>
    </WorkspaceLayout>
  );
};

export default SettingsPage;
