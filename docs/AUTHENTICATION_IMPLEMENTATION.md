# Authentication Implementation

The authentication experience is frontend-only and isolated in route pages and
small components so mock handlers can later be replaced by backend adapters.

## Routes

- `/login` — demo credential login with error state.
- `/register` — validated registration form.
- `/verify-otp` — six-digit OTP demo using `123456`.
- `/register-success` — account-created confirmation and return-to-login action.
- `/workspace` — IDE foundation reached after successful demo login.

## Mock behavior

The accepted demo login is documented in `docs/FRONTEND_TEST_CREDENTIALS.md`.
Google, GitHub, email delivery, and cloud authentication are UI-only. No
credentials or passwords are stored in `localStorage`.

Registration validates required fields, email format, password length,
confirmation matching, date of birth, and terms acceptance before routing to
OTP. OTP accepts only `123456`, with invalid-code feedback and a clearly marked
resend placeholder.

The requested [Smoke Login reference](https://21st.dev/@aakashmehra/components/smoke-login)
and [Quarto OTP reference](https://21st.dev/@codeandchill/components/quarto-otp-input)
are represented by local, theme-adapted components in
`src/components/ui/sign-in.tsx` and `src/components/auth/OtpInput.tsx`.
