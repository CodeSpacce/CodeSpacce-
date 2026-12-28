import { ArrowRight, GitBranch, Lock, Mail, User } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import AuthField from '../components/AuthField';
import { CodeSpaceMark, usePrimaryHover } from '../components/AuthShell';
import AuthErrorAlert from '../components/auth/AuthErrorAlert';
import GoogleSignInButton from '../components/auth/GoogleSignInButton';
import PasswordStrengthMeter from '../components/auth/PasswordStrengthMeter';
import { Spinner, useToast } from '../components/ui';
import { authService } from '../services/authService';
import { saveLocalGithubHandle } from '../utils/profilePreferences';
import type {
  AuthRouteLocationState,
  RegisterErrors,
  RegisterLocationState,
  RegistrationFormData,
} from '../types/auth';
import {
  hasValidationErrors,
  mapAuthErrorMessage,
  mapOAuthErrorParam,
  validateRegisterForm,
} from '../utils/validation';

export default function Register() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { notify } = useToast();
  const setPrimaryHover = usePrimaryHover();

  const locationState = location.state as (RegisterLocationState & AuthRouteLocationState) | null;
  const draft = locationState?.registration;
  const rawOAuthErrorParam = searchParams.get('oauth_error');
  const rawLegacyOAuthError = searchParams.get('error');
  const oauthQueryError =
    mapOAuthErrorParam(rawOAuthErrorParam) ??
    (rawLegacyOAuthError ? `Google sign-up failed: ${rawLegacyOAuthError}` : null);

  const [fullName, setFullName] = useState(() => draft?.fullName ?? '');
  const [email, setEmail] = useState(() => draft?.email ?? '');
  const [github, setGithub] = useState(() => draft?.github ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<RegisterErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(
    () => locationState?.error ?? oauthQueryError ?? null
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (locationState?.error) {
      setSubmitError(locationState.error);
    } else if (oauthQueryError) {
      setSubmitError(oauthQueryError);
    }
  }, [locationState?.error, oauthQueryError]);

  const clearFieldError = (field: keyof RegisterErrors) => {
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
    if (submitError) setSubmitError(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    setSubmitError(null);

    const nextErrors = validateRegisterForm({
      fullName,
      email,
      github,
      password,
      confirmPassword,
    });

    if (hasValidationErrors(nextErrors)) {
      setErrors(nextErrors);
      return;
    }

    const registration: RegistrationFormData = {
      fullName: fullName.trim(),
      email: email.trim(),
      github: github.trim() || undefined,
      password,
    };

    if (registration.github) {
      saveLocalGithubHandle(registration.email, registration.github);
    }

    setErrors({});

    if (!authService.isBackendConfigured()) {
      navigate('/verify-otp', {
        state: {
          email: registration.email,
          registration,
          demoFlow: true,
        },
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await authService.register(registration);

      if (response.requires_otp) {
        navigate('/verify-otp', {
          state: {
            email: response.email || registration.email,
            registration,
            demoFlow: false,
            expiresInSeconds: response.expires_in_seconds,
            resendCooldownSeconds: response.resend_cooldown_seconds,
          },
        });
      } else {
        navigate('/login', {
          state: {
            notice: response.message || 'Account created. Please sign in.',
          },
        });
      }
    } catch (error) {
      const friendly = mapAuthErrorMessage(error, 'register');
      setSubmitError(friendly);
      notify({ variant: 'error', message: friendly });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleError = (message: string) => {
    setSubmitError(message);
    notify({ variant: 'error', message });
  };

  return (
    <div className="flex flex-col items-center">
      <CodeSpaceMark className="cs-mark cs-rise h-10 w-10 sm:h-[56px] sm:w-[56px]" />

      <h1 className="cs-rise cs-delay-1 mt-2.5 mb-1 text-[26px] font-bold leading-[1.08] tracking-[-0.03em] text-[var(--cs-navy)] sm:mt-4 sm:mb-1.5 sm:text-[36px]">
        Create your account.
      </h1>

      <p className="cs-rise cs-delay-2 mb-4 text-[13.5px] leading-relaxed text-[var(--cs-muted)] sm:mb-6 sm:text-[15px]">
        Enter your Gmail address and choose a dedicated CodeSpacce password.
      </p>

      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="w-full">
        <AuthField
          label="Full Name"
          icon={User}
          type="text"
          name="fullName"
          autoComplete="name"
          placeholder="Full Name"
          heightClass="h-[44px] sm:h-[50px]"
          value={fullName}
          onChange={(e) => {
            setFullName(e.target.value);
            clearFieldError('fullName');
          }}
          error={errors.fullName}
          animationClass="cs-rise cs-delay-2"
        />

        <AuthField
          label="Gmail / Email Address"
          icon={Mail}
          type="email"
          name="email"
          autoComplete="email"
          placeholder="Gmail / Email Address"
          heightClass="h-[44px] sm:h-[50px]"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            clearFieldError('email');
          }}
          error={errors.email}
          animationClass="cs-rise cs-delay-3"
        />

        <AuthField
          label="GitHub Username or Profile URL (optional)"
          icon={GitBranch}
          type="text"
          name="github"
          autoComplete="off"
          placeholder="GitHub username or URL (optional)"
          helperText="Saved locally in your browser for workspace preview. Backend registration currently persists name, email, and password."
          heightClass="h-[44px] sm:h-[50px]"
          value={github}
          onChange={(e) => {
            setGithub(e.target.value);
            clearFieldError('github');
          }}
          error={errors.github}
          animationClass="cs-rise cs-delay-3"
        />

        <AuthField
          label="CodeSpacce Password"
          icon={Lock}
          isPassword
          name="password"
          autoComplete="new-password"
          placeholder="CodeSpacce Password (8+ chars)"
          helperText="Use a dedicated CodeSpacce password (not your Gmail password)."
          heightClass="h-[44px] sm:h-[50px]"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            clearFieldError('password');
          }}
          error={errors.password}
          animationClass="cs-rise cs-delay-4"
        />

        <PasswordStrengthMeter password={password} />

        <AuthField
          label="Confirm Password"
          icon={Lock}
          isPassword
          name="confirmPassword"
          autoComplete="new-password"
          placeholder="Confirm CodeSpacce Password"
          heightClass="h-[44px] sm:h-[50px]"
          value={confirmPassword}
          onChange={(e) => {
            setConfirmPassword(e.target.value);
            clearFieldError('confirmPassword');
          }}
          error={errors.confirmPassword}
          animationClass="cs-rise cs-delay-4"
        />

        <button
          type="submit"
          disabled={isSubmitting}
          aria-busy={isSubmitting || undefined}
          onPointerEnter={() => setPrimaryHover(true)}
          onPointerLeave={() => setPrimaryHover(false)}
          className="cs-primary cs-rise cs-delay-5 mt-2 disabled:cursor-not-allowed disabled:opacity-65 sm:mt-3"
        >
          {isSubmitting ? (
            <>
              <Spinner size="sm" label="Creating account" className="[&_svg]:text-white" />
              <span>Creating Account...</span>
            </>
          ) : (
            <>
              <span>Create Account</span>
              <ArrowRight className="cs-arrow" aria-hidden="true" />
            </>
          )}
        </button>

        <AuthErrorAlert message={submitError} variant="error" />
      </form>

      <div className="cs-rise cs-delay-5 my-4 flex w-full items-center gap-3 text-xs text-[var(--cs-muted)]">
        <span className="h-[1px] flex-1 bg-[var(--cs-border)]" aria-hidden="true" />
        <span>or</span>
        <span className="h-[1px] flex-1 bg-[var(--cs-border)]" aria-hidden="true" />
      </div>

      <div className="cs-rise cs-delay-5 w-full">
        <GoogleSignInButton
          intent="signup"
          label="Sign up with Google"
          disabled={isSubmitting}
          onError={handleGoogleError}
        />
      </div>

      <p className="cs-rise cs-delay-5 mt-3.5 text-[13.5px] text-[var(--cs-muted)] sm:mt-5 sm:text-[14px]">
        Already have an account?{' '}
        <Link
          to="/login"
          className="font-medium text-[var(--cs-logo-emerald)] underline decoration-[var(--cs-coral)]/70 underline-offset-[3px] transition-colors hover:text-[var(--cs-navy)]"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}
