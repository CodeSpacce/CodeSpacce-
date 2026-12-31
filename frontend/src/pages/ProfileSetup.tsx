import { ArrowRight, CheckCircle2, Image, Mail, User } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import AuthField from '../components/AuthField';
import { CodeSpaceMark, usePrimaryHover } from '../components/AuthShell';
import AuthErrorAlert from '../components/auth/AuthErrorAlert';
import { Button, useToast } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { authService } from '../services/authService';
import type { AuthRouteLocationState, ProfileSetupErrors } from '../types/auth';
import {
  hasValidationErrors,
  validateProfileSetupForm,
} from '../utils/validation';

export default function ProfileSetup() {
  const location = useLocation();
  const navigate = useNavigate();
  const { notify } = useToast();
  const setPrimaryHover = usePrimaryHover();
  const { user, updateLocalUserProfile, applyBackendUserProfile } = useAuth();

  const routeState = location.state as AuthRouteLocationState | null;
  const initialName = user?.fullName || routeState?.registration?.fullName || '';
  const initialEmail = user?.email || routeState?.registration?.email || '';
  const initialAvatar = user?.profileImage || '';

  const [fullName, setFullName] = useState(initialName);
  const [profileImage, setProfileImage] = useState(initialAvatar);
  const hasEditedFullNameRef = useRef(false);
  const hasEditedProfileImageRef = useRef(false);

  useEffect(() => {
    if (!hasEditedFullNameRef.current && user?.fullName) {
      setFullName(user.fullName);
    }
    if (!hasEditedProfileImageRef.current && user?.profileImage) {
      setProfileImage(user.profileImage);
    }
  }, [user?.fullName, user?.profileImage]);
  const [errors, setErrors] = useState<ProfileSetupErrors>({});
  const [isSaving, setIsSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const isBackendMode = authService.isBackendConfigured();
  const isCloudProfileUpdateSupported = authService.isProfileUpdateSupported();

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    setSaveNotice(null);
    setSaveError(null);

    const nextErrors = validateProfileSetupForm({ fullName, profileImage });
    if (hasValidationErrors(nextErrors)) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setIsSaving(true);

    try {
      if (isCloudProfileUpdateSupported && user?.source === 'backend') {
        const updated = await authService.updateProfile({
          fullName: fullName.trim(),
          profileImage: profileImage.trim() || null,
        });
        applyBackendUserProfile(updated);
        setSaveNotice('Profile updated and persisted to your CodeSpacce account.');
        notify({
          variant: 'success',
          message: 'Profile saved to backend.',
        });
      } else {
        updateLocalUserProfile({
          fullName: fullName.trim(),
          profileImage: profileImage.trim() || null,
        });
        setSaveNotice('Profile details updated in local session preview.');
        notify({
          variant: 'info',
          message: 'Local session profile updated.',
        });
      }
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : 'Unable to save profile updates.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleContinueToDashboard = () => {
    navigate('/dashboard', {
      state: {
        registration: {
          fullName: fullName.trim() || initialName,
          email: initialEmail,
          github: user?.github ?? routeState?.registration?.github,
        },
      },
    });
  };

  return (
    <div className="flex flex-col items-center">
      <CodeSpaceMark className="cs-mark cs-rise h-11 w-11 sm:h-14 sm:w-14" />

      <h1 className="cs-rise cs-delay-1 mt-3 mb-1.5 text-[26px] font-bold leading-[1.08] tracking-[-0.03em] text-[var(--cs-navy)] sm:text-[34px]">
        Profile setup.
      </h1>

      <p className="cs-rise cs-delay-2 mb-5 max-w-[350px] text-[13.5px] leading-relaxed text-[var(--cs-muted)] sm:text-[15px]">
        Confirm your display name and optional avatar URL before entering the dashboard.
      </p>

      <form onSubmit={handleSubmit} noValidate className="w-full">
        {isBackendMode && !isCloudProfileUpdateSupported ? (
          <div className="mb-3 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] px-3.5 py-2.5 text-left text-xs text-[var(--cs-muted)]">
            Account info loaded from backend <code className="font-mono">/auth/me</code> (Provider:{' '}
            <strong className="text-[var(--cs-navy)]">{user?.authProvider ?? 'email'}</strong>).
            Changes below apply only to your current browser session until{' '}
            <code className="font-mono">PATCH /auth/me</code> is implemented.
          </div>
        ) : null}
        <AuthField
          label="Display Name"
          icon={User}
          type="text"
          name="fullName"
          autoComplete="name"
          placeholder="Display Name"
          heightClass="h-[46px] sm:h-[52px]"
          value={fullName}
          onChange={(e) => {
            hasEditedFullNameRef.current = true;
            setFullName(e.target.value);
            if (errors.fullName) setErrors((prev) => ({ ...prev, fullName: undefined }));
          }}
          error={errors.fullName}
          animationClass="cs-rise cs-delay-2"
        />

        <AuthField
          label="Account Email"
          icon={Mail}
          type="email"
          name="email"
          value={initialEmail}
          disabled
          readOnly
          helperText="Account email is verified and read-only."
          heightClass="h-[46px] sm:h-[52px]"
          animationClass="cs-rise cs-delay-3"
        />

        <AuthField
          label="Profile Image URL (optional)"
          icon={Image}
          type="url"
          name="profileImage"
          placeholder="https://example.com/avatar.png (optional)"
          helperText="Matches User.profile_image field in backend user schema."
          heightClass="h-[46px] sm:h-[52px]"
          value={profileImage}
          onChange={(e) => {
            hasEditedProfileImageRef.current = true;
            setProfileImage(e.target.value);
            if (errors.profileImage) setErrors((prev) => ({ ...prev, profileImage: undefined }));
          }}
          error={errors.profileImage}
          animationClass="cs-rise cs-delay-3"
        />

        <button
          type="submit"
          disabled={isSaving}
          onPointerEnter={() => setPrimaryHover(true)}
          onPointerLeave={() => setPrimaryHover(false)}
          className="cs-primary cs-rise cs-delay-4 mt-2 disabled:opacity-60"
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          <span>
            {isSaving
              ? 'Saving...'
              : isCloudProfileUpdateSupported
                ? 'Save Profile'
                : 'Apply to Current Session'}
          </span>
        </button>

        <AuthErrorAlert message={saveError} variant="error" />
        <AuthErrorAlert message={saveNotice} variant="info" />
      </form>

      <div className="cs-rise cs-delay-5 mt-4 flex w-full items-center justify-center gap-3">
        <Button
          variant="secondary"
          size="md"
          fullWidth
          onClick={handleContinueToDashboard}
          rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
        >
          Continue to Dashboard
        </Button>
      </div>
    </div>
  );
}
