from email.message import EmailMessage
import html
import smtplib

from app.database.config import Settings


class EmailDeliveryError(Exception):
    """Raised when SMTP email configuration or delivery fails."""


def _deliver_smtp_message(
    *,
    message: EmailMessage,
    failure_message: str,
    settings: Settings,
) -> None:
    """Transmit a prepared EmailMessage over configured SMTP TLS/SSL transport."""
    host, port, _from_email = settings.require_smtp_config()
    try:
        if settings.smtp_use_ssl:
            with smtplib.SMTP_SSL(host, port, timeout=settings.smtp_timeout_seconds) as client:
                if settings.smtp_username and settings.smtp_password:
                    client.login(settings.smtp_username, settings.smtp_password)
                client.send_message(message)
        else:
            with smtplib.SMTP(host, port, timeout=settings.smtp_timeout_seconds) as client:
                client.ehlo()
                if settings.smtp_use_tls:
                    client.starttls()
                    client.ehlo()
                if settings.smtp_username and settings.smtp_password:
                    client.login(settings.smtp_username, settings.smtp_password)
                client.send_message(message)
    except (OSError, smtplib.SMTPException) as exc:
        raise EmailDeliveryError(failure_message) from exc


def build_password_reset_message(
    *,
    to_email: str,
    from_email: str,
    user_name: str,
    reset_url: str,
    expires_in_minutes: int,
) -> EmailMessage:
    """Construct a plain-text and HTML password reset EmailMessage."""
    message = EmailMessage()
    message["Subject"] = "Reset your CodeSpacce password"
    message["From"] = from_email
    message["To"] = to_email

    greeting = f"Hi {user_name}," if user_name.strip() else "Hello,"
    html_greeting = (
        f"Hi {html.escape(user_name, quote=True)},"
        if user_name.strip()
        else "Hello,"
    )
    safe_reset_url = html.escape(reset_url, quote=True)
    plain_body = (
        f"{greeting}\n\n"
        "We received a request to reset your CodeSpacce password.\n"
        f"Use the link below within {expires_in_minutes} minutes:\n\n"
        f"{reset_url}\n\n"
        "If you did not request a password reset, you can safely ignore this email.\n"
    )
    html_body = (
        "<html><body>"
        f"<p>{html_greeting}</p>"
        "<p>We received a request to reset your CodeSpacce password.</p>"
        f"<p><a href=\"{safe_reset_url}\">Reset Password</a> "
        f"(expires in {expires_in_minutes} minutes)</p>"
        "<p>If you did not request this, you can safely ignore this message.</p>"
        "</body></html>"
    )

    message.set_content(plain_body)
    message.add_alternative(html_body, subtype="html")
    return message


def build_registration_otp_message(
    *,
    to_email: str,
    from_email: str,
    user_name: str,
    otp_code: str,
    expires_in_minutes: int,
) -> EmailMessage:
    """Construct a plain-text and HTML email verification OTP EmailMessage."""
    message = EmailMessage()
    message["Subject"] = "Your CodeSpacce verification code"
    message["From"] = from_email
    message["To"] = to_email

    greeting = f"Hi {user_name}," if user_name.strip() else "Hello,"
    html_greeting = (
        f"Hi {html.escape(user_name, quote=True)},"
        if user_name.strip()
        else "Hello,"
    )
    safe_otp_code = html.escape(otp_code, quote=True)
    plain_body = (
        f"{greeting}\n\n"
        "Use this 4-digit verification code to verify your CodeSpacce account:\n\n"
        f"{otp_code}\n\n"
        f"This code expires in {expires_in_minutes} minutes.\n"
        "If you did not create a CodeSpacce account, you can safely ignore this email.\n"
    )
    html_body = (
        "<html><body>"
        f"<p>{html_greeting}</p>"
        "<p>Use this 4-digit verification code to verify your CodeSpacce account:</p>"
        f"<p style=\"font-size:24px;font-weight:bold;letter-spacing:6px;\">{safe_otp_code}</p>"
        f"<p>This code expires in {expires_in_minutes} minutes.</p>"
        "<p>If you did not request this, you can safely ignore this email.</p>"
        "</body></html>"
    )

    message.set_content(plain_body)
    message.add_alternative(html_body, subtype="html")
    return message


def send_password_reset_email(
    *,
    to_email: str,
    user_name: str,
    reset_url: str,
    expires_in_minutes: int,
    settings: Settings,
) -> None:
    """Send a password reset email over configured SMTP transport."""
    _host, _port, from_email = settings.require_smtp_config()
    message = build_password_reset_message(
        to_email=to_email,
        from_email=from_email,
        user_name=user_name,
        reset_url=reset_url,
        expires_in_minutes=expires_in_minutes,
    )
    _deliver_smtp_message(
        message=message,
        failure_message="Unable to send password reset email right now.",
        settings=settings,
    )


def send_registration_otp_email(
    *,
    to_email: str,
    user_name: str,
    otp_code: str,
    expires_in_minutes: int,
    settings: Settings,
) -> None:
    """Send a registration verification OTP email over configured SMTP transport."""
    _host, _port, from_email = settings.require_smtp_config()
    message = build_registration_otp_message(
        to_email=to_email,
        from_email=from_email,
        user_name=user_name,
        otp_code=otp_code,
        expires_in_minutes=expires_in_minutes,
    )
    _deliver_smtp_message(
        message=message,
        failure_message="Unable to send verification code right now.",
        settings=settings,
    )
