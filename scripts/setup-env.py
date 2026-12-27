#!/usr/bin/env python3
"""
The Logbook - Environment Configuration Setup Script

This script helps you generate a secure .env file with all required secrets.

Usage:
    python3 scripts/setup-env.py

Options:
    --unraid    Generate configuration optimized for Unraid deployment
    --help      Show this help message
"""

import os
import re
import secrets
import sys
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit


def generate_secret_key():
    """Generate a secure SECRET_KEY (64 bytes URL-safe)"""
    return secrets.token_urlsafe(64)


def generate_encryption_key():
    """Generate a secure ENCRYPTION_KEY (32 bytes hex)"""
    return secrets.token_hex(32)


def generate_encryption_salt():
    """Generate a secure ENCRYPTION_SALT (16 bytes hex)"""
    return secrets.token_hex(16)


def generate_password(length=32):
    """Generate a secure password"""
    return secrets.token_urlsafe(length)


def get_user_input(prompt, default=None, required=True):
    """Get user input with optional default"""
    if default:
        prompt = f"{prompt} [{default}]: "
    else:
        prompt = f"{prompt}: "

    while True:
        value = input(prompt).strip()
        if value:
            return value
        elif default:
            return default
        elif not required:
            return ""
        else:
            print("This field is required. Please enter a value.")


# The backup sidecar passes this straight to `date -d "today $BACKUP_TIME"`
# (scripts/backup-sidecar.sh); anything else makes every scheduled run fail.
BACKUP_TIME_RE = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")


def get_backup_time():
    """Ask for the daily backup time until it is a valid UTC HH:MM."""
    while True:
        value = get_user_input("Daily backup time, UTC (HH:MM)", default="02:00")
        if BACKUP_TIME_RE.match(value):
            return value
        print("Enter a 24-hour time such as 02:00 or 23:30.")


def get_https_address():
    """Ask for the address members open the site on until it is an https:// one."""
    while True:
        value = get_user_input("HTTPS address (e.g. https://logbook.yourdept.org)")
        parts = urlsplit(value)
        if parts.scheme == "https" and parts.hostname:
            return value.rstrip("/")
        print("Enter the full address, starting with https://.")


def quote_env_value(value):
    """Quote a value that Docker Compose would otherwise read differently.

    Unquoted, `$` starts a variable and ` #` a comment, so a mail password
    holding either would be cut short without any error.
    """
    if re.fullmatch(r"[\w./:@%+,=-]*", value) or value == "The Logbook":
        return value
    if "'" not in value:
        return f"'{value}'"
    escaped = value.replace("\\", "\\\\").replace('"', '\\"').replace("$", "\\$")
    return f'"{escaped}"'


def fill_template(template, config):
    """Return the template with each setting's own line replaced.

    A setting the template has no line for is added at the end, so nothing the
    person answered is lost.
    """
    remaining = dict(config)
    lines = []
    for line in template.splitlines():
        key = line.split("=", 1)[0]
        if "=" in line and key in config:
            line = f"{key}={quote_env_value(config[key])}"
            remaining.pop(key, None)
        lines.append(line)
    if remaining:
        lines += ["", "# Added by scripts/setup-env.py"]
        lines += [f"{key}={quote_env_value(value)}" for key, value in remaining.items()]
    return "\n".join(lines) + "\n"


def write_private(path, text):
    """Write a file only its owner can read: it holds every secret."""
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w") as handle:
        os.fchmod(handle.fileno(), 0o600)
        handle.write(text)


def main():
    """Main setup function"""
    print("=" * 60)
    print("  THE LOGBOOK - Environment Configuration Setup")
    print("=" * 60)
    print()

    # Check if running with --unraid flag
    is_unraid = "--unraid" in sys.argv

    if "--help" in sys.argv:
        print(__doc__)
        sys.exit(0)

    # Determine if we're in Unraid mode
    if is_unraid:
        print("🚀 Generating Unraid-optimized configuration...")
        env_file = Path("unraid/.env")
        example_file = Path("unraid/.env.example")
    else:
        print("🚀 Generating standard configuration...")
        env_file = Path(".env")
        example_file = Path(".env.example")

    # Check if .env already exists
    if env_file.exists():
        response = get_user_input(
            f"\n⚠️  {env_file} already exists. Overwrite? (yes/no)",
            default="no",
            required=True,
        )
        if response.lower() not in ["yes", "y"]:
            print("\n❌ Setup cancelled. Existing .env file preserved.")
            sys.exit(0)

    if not example_file.exists():
        print(f"❌ Error: {example_file} not found!")
        sys.exit(1)

    print("\n📝 This wizard will help you configure The Logbook.")
    print("   Press Enter to use default values shown in brackets.\n")

    # Generate all secrets
    print("🔐 Generating secure secrets...")
    config = {
        "SECRET_KEY": generate_secret_key(),
        "ENCRYPTION_KEY": generate_encryption_key(),
        "ENCRYPTION_SALT": generate_encryption_salt(),
        "MYSQL_ROOT_PASSWORD": generate_password(),
        "DB_PASSWORD": generate_password(),
        "REDIS_PASSWORD": generate_password(),
    }
    print("   ✓ Security keys generated\n")

    # Basic configuration
    print("📋 Application Settings:")
    config["APP_NAME"] = get_user_input("Application name", default="The Logbook")
    config["ENVIRONMENT"] = get_user_input(
        "Environment (development/staging/production)",
        default="production" if is_unraid else "development",
    )
    config["DEBUG"] = "false" if config["ENVIRONMENT"] == "production" else "true"
    print()

    # Database configuration
    print("🗄️  Database Settings:")
    config["DB_NAME"] = get_user_input("Database name", default="the_logbook")
    config["DB_USER"] = get_user_input("Database user", default="logbook_user")
    print()

    # Network configuration
    print("🌐 Network Settings:")
    if is_unraid:
        print("   Signing in works over HTTPS only. Enter the address your reverse")
        print("   proxy answers on; it forwards to this server's port 7880.")
        config["ALLOWED_ORIGINS"] = get_https_address()
        config["FRONTEND_PORT"] = "7880"
        config["BACKEND_PORT"] = "7881"
        config["PUID"] = get_user_input("User ID (PUID)", default="99")
        config["PGID"] = get_user_input("Group ID (PGID)", default="100")
    else:
        origins = get_user_input(
            "Allowed origins (comma-separated)",
            default="http://localhost:3000,http://127.0.0.1:3000",
        )
        config["ALLOWED_ORIGINS"] = origins
        config["FRONTEND_PORT"] = get_user_input("Frontend port", default="3000")
        config["BACKEND_PORT"] = get_user_input("Backend port", default="3001")

    # Every link in an outgoing email (password resets, ballots, reminders)
    # is built from FRONTEND_URL. Default to the first allowed origin, which
    # is the address this setup was just told members use.
    first_origin = config["ALLOWED_ORIGINS"].split(",")[0].strip()
    print("   The address members open the site on, used for links in emails")
    print("   (e.g. https://logbook.yourdept.org).")
    config["FRONTEND_URL"] = get_user_input("Public site address", default=first_origin)
    print()

    # Timezone
    print("🕐 Timezone:")
    config["TZ"] = get_user_input("Timezone", default="America/New_York")
    print()

    # Modules are enabled per organization at runtime (organization settings →
    # enabled_modules); there are no MODULE_*_ENABLED deployment flags to prompt for.

    # Email configuration
    print("📧 Email Configuration (optional):")
    email_enabled = get_user_input("Enable email notifications? (yes/no)", default="no")
    config["EMAIL_ENABLED"] = (
        "true" if email_enabled.lower() in ["yes", "y"] else "false"
    )

    if config["EMAIL_ENABLED"] == "true":
        config["SMTP_HOST"] = get_user_input("SMTP host", default="smtp.gmail.com")
        config["SMTP_PORT"] = get_user_input("SMTP port", default="587")
        config["SMTP_USER"] = get_user_input("SMTP username/email", required=True)
        config["SMTP_PASSWORD"] = get_user_input("SMTP password", required=True)
        config["SMTP_FROM_EMAIL"] = get_user_input(
            "From email address", default=config["SMTP_USER"]
        )
    else:
        config["SMTP_HOST"] = "smtp.gmail.com"
        config["SMTP_PORT"] = "587"
        config["SMTP_USER"] = ""
        config["SMTP_PASSWORD"] = ""
        config["SMTP_FROM_EMAIL"] = "noreply@example.com"
    print()

    # Backup configuration
    print("💾 Backup Settings:")
    config["BACKUP_TIME"] = get_backup_time()
    config["BACKUP_RETENTION_DAYS"] = get_user_input(
        "Backup retention days", default="30"
    )
    config["BACKUP_RETENTION_MONTHS"] = get_user_input(
        "Months to also keep one backup a month (0 for none)", default="12"
    )
    print()

    # Monitoring
    print("📊 Monitoring:")
    config["LOG_LEVEL"] = get_user_input(
        "Log level (DEBUG/INFO/WARNING/ERROR/CRITICAL)", default="INFO"
    )
    config["ENABLE_DOCS"] = get_user_input(
        "Enable API documentation? (true/false)",
        default="false" if config["ENVIRONMENT"] == "production" else "true",
    )
    print()

    if config["ENVIRONMENT"] == "production" and not is_unraid:
        # docker-compose.yml alone is the development stack. The bundled MySQL
        # and Redis have no TLS, and the production stack does not start until
        # that is said outright (docs/DEPLOYMENT.md).
        config["COMPOSE_FILE"] = "docker-compose.yml:docker-compose.prod.yml"
        config["SECURITY_REQUIRE_TLS"] = "false"

    # Write configuration file
    print("💾 Writing configuration file...")

    output = fill_template(example_file.read_text(), config)

    if env_file.exists():
        # The old secrets still open the data that was made with them.
        kept = env_file.with_name(f".env.old.{datetime.now():%Y%m%d_%H%M%S}")
        write_private(kept, env_file.read_text())
        print(f"   ✓ Previous settings kept in {kept}")

    write_private(env_file, output)

    print(f"   ✓ Configuration written to {env_file}\n")

    # Summary
    print("=" * 60)
    print("✅ Setup Complete!")
    print("=" * 60)
    print()
    print("🔐 Important Security Notes:")
    print("   • Your secrets have been generated securely")
    print("   • Never commit .env files to version control")
    print("   • Keep your .env file secure and backed up separately")
    print("   • Rotate secrets regularly (every 90 days recommended)")
    print()
    print("🚀 Next Steps:")
    print()
    if is_unraid:
        print("   1. Review your configuration:")
        print(f"      nano {env_file}")
        print()
        print("   2. Put it beside docker-compose.yml, and start the application:")
        print(f"      cp {env_file} /mnt/user/appdata/the-logbook/.env")
        print("      cd /mnt/user/appdata/the-logbook")
        print("      docker compose up -d")
        print()
        print("   3. Check the logs:")
        print("      docker compose logs -f")
        print()
        print("   4. Access the application:")
        print(f"      {config['FRONTEND_URL']}")
    else:
        print("   1. Review your configuration:")
        print(f"      cat {env_file}")
        print()
        print("   2. Start the application:")
        print("      docker compose up -d")
        print()
        print("   3. Check the logs:")
        print("      docker compose logs -f")
        print()
        print("   4. Access the application:")
        print(f"      {config['FRONTEND_URL']}")
    print()
    print("📖 For more information:")
    print("   • Documentation: README.md")
    print("   • All config options: .env.example.full")
    print("   • Unraid guide: unraid/UNRAID-INSTALLATION.md")
    print()
    print("=" * 60)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\n\n❌ Setup cancelled by user.")
        sys.exit(1)
    except Exception as e:
        print(f"\n\n❌ Error: {e}")
        sys.exit(1)
