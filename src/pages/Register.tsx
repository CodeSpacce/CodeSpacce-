import { ArrowRight, GitBranch, Lock, Mail, User } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import AuthField from '../components/AuthField';
import { CodeSpaceMark, usePrimaryHover } from '../components/AuthShell';
import type {
  RegisterErrors,
  RegisterLocationState,
  RegistrationFormData,
} from '../types/auth';
import { hasValidationErrors, validateRegisterForm } from '../utils/validation';

export default function Register() {
  const location = useLocation();
  const navigate = useNavigate();
  const setPrimaryHover = usePrimaryHover();
  const locationState = location.state as RegisterLocationState | null;
  const draft = locationState?.registration;

  const [fullName, setFullName] = useState(() => draft?.fullName ?? '');
  const [email, setEmail] = useState(() => draft?.email ?? '');
  const [github, setGithub] = useState(() => draft?.github ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<RegisterErrors>({});

  const clearFieldError = (field: keyof RegisterErrors) => {
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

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

    setErrors({});
    navigate('/verify-otp', {
      state: {
        email: registration.email,
        registration,
      },
    });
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

      <form onSubmit={handleSubmit} noValidate className="w-full">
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
          onPointerEnter={() => setPrimaryHover(true)}
          onPointerLeave={() => setPrimaryHover(false)}
          className="cs-primary cs-rise cs-delay-5 mt-2 sm:mt-3"
        >
          <span>Create Account</span>
          <ArrowRight className="cs-arrow" aria-hidden="true" />
        </button>
      </form>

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
