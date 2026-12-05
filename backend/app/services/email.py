"""Outgoing email. Uses SMTP when configured (a free Gmail app password, Brevo or
Resend SMTP all work). Without SMTP, development builds print the link to the log
so you can still verify accounts locally."""

from __future__ import annotations

import logging
import smtplib
import ssl
from email.message import EmailMessage

from app.core.config import get_settings

log = logging.getLogger("hive.email")


def send_email(to: str, subject: str, text: str) -> bool:
    s = get_settings()
    if not s.email_enabled:
        if s.is_production:
            log.error("SMTP is not configured; could not send '%s'", subject)
        else:
            log.warning("[dev email] to=%s subject=%s\n%s", to, subject, text)
        return False
    msg = EmailMessage()
    msg["From"] = s.smtp_from
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(text)
    try:
        with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=15) as smtp:
            smtp.starttls(context=ssl.create_default_context())
            if s.smtp_user:
                smtp.login(s.smtp_user, s.smtp_password)
            smtp.send_message(msg)
        return True
    except Exception as exc:  # surfaced in logs, never swallowed silently
        log.error("Email send failed: %s", exc)
        return False


def send_verification(to: str, token: str) -> bool:
    url = f"{get_settings().frontend_url}/verify-email?token={token}"
    return send_email(
        to,
        "Verify your Hive Code account",
        f"Welcome to Hive Code!\n\nConfirm your email address:\n{url}\n\nThis link expires in 24 hours.",
    )


def send_password_reset(to: str, token: str) -> bool:
    url = f"{get_settings().frontend_url}/reset-password?token={token}"
    return send_email(
        to,
        "Reset your Hive Code password",
        f"Someone asked to reset your Hive Code password.\n\nReset it here:\n{url}\n\n"
        "This link expires in 1 hour. If this wasn't you, ignore this email.",
    )
