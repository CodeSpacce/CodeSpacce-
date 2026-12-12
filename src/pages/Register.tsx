import { ArrowRight, GitBranch, Lock, Mail, User } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthField from '../components/AuthField';
import AuthShell, { CodeSpaceMark, usePrimaryHover } from '../components/AuthShell';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;

interface RegisterErrors {
  fullName?: string;
  email?: string;
  github?: string;
  password?: string;
  confirmPassword?: string;
}

function RegisterForm() {
  const navigate = useNavigate();
  const setPrimaryHover = usePrimaryHover();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [github, setGithub] = useState('');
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

    const nextErrors: RegisterErrors = {};
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();
    const trimmedGithub = github.trim();

    if (!trimmedName) {
      nextErrors.fullName = 'Full name is required.';
    } else if (trimmedName.length < 2) {
      nextErrors.fullName = 'Full name must be at least 2 characters.';
    }

    if (!trimmedEmail) {
      nextErrors.email = 'Gmail or email address is required.';
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      nextErrors.email = 'Enter a valid email address.';
    }

    if (trimmedGithub && /\s/.test(trimmedGithub)) {
      nextErrors.github = 'GitHub username or URL cannot contain spaces.';
    }

    if (!password) {
      nextErrors.password = 'CodeSpacce password is required.';
    } else if (password.length < MIN_PASSWORD_LENGTH) {
      nextErrors.password = `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
    }

    if (!confirmPassword) {
      nextErrors.confirmPassword = 'Please confirm your CodeSpacce password.';
    } else if (confirmPassword !== password) {
      nextErrors.confirmPassword = 'Passwords do not match.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    navigate('/verify-otp', {
      state: {
        email: trimmedEmail,
      },
    });
  };

  return (
    <div className="flex flex-col items-center">
      <CodeSpaceMark className="cs-mark cs-rise h-13 w-13 sm:h-[56px] sm:w-[56px]" />

      <h1 className="cs-rise cs-delay-1 mt-4 mb-1.5 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-[var(--cs-navy)] sm:text-[36px]">
        Create your account.
      </h1>

      <p className="cs-rise cs-delay-2 mb-6 text-[14px] leading-relaxed text-[var(--cs-muted)] sm:text-[15px]">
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
          heightClass="h-[50px]"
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
          heightClass="h-[50px]"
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
          heightClass="h-[50px]"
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
          heightClass="h-[50px]"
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
          heightClass="h-[50px]"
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
          className="cs-primary cs-rise cs-delay-5 mt-3"
        >
          <span>Create Account</span>
          <ArrowRight className="cs-arrow" aria-hidden="true" />
        </button>
      </form>

      <p className="cs-rise cs-delay-5 mt-5 text-[14px] text-[var(--cs-muted)]">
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

export default function Register() {
  return (
    <AuthShell
      maxWidthClass="max-w-[430px]"
      headerAction={
        <>
          <span className="hidden sm:inline">Already have an account?</span>
          <Link to="/login" className="cs-pill-link">
            <span>Sign in</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </>
      }
    >
      <RegisterForm />
    </AuthShell>
  );
}
