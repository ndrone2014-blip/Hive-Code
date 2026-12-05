"""Central, environment-based configuration.

Every secret comes from the environment (or a .env file). Nothing is hardcoded.
"""

from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # --- General -----------------------------------------------------------
    app_name: str = "Hive Code"
    environment: str = Field("development", description="development | production | test")
    debug: bool = False
    frontend_url: str = "http://localhost:3000"
    # Public URL of this backend, used for building WebSocket URLs in docs/logs.
    backend_public_url: str = "http://localhost:8000"
    cors_origins: str = "http://localhost:3000"

    # --- Secrets -----------------------------------------------------------
    # Used to sign short-lived tickets/states. Must be long and random in production.
    secret_key: str = "dev-only-change-me-dev-only-change-me"
    # 32-byte urlsafe base64 key for AES-GCM encryption of stored credentials.
    # Generate with: python -c "import os,base64;print(base64.urlsafe_b64encode(os.urandom(32)).decode())"
    encryption_key: str = ""

    # --- Database ----------------------------------------------------------
    database_url: str = "postgresql+psycopg://hive:hive@localhost:5432/hive"
    # Connection pool. Sync endpoints and their dependencies run in a thread pool; if that pool can
    # hold more requests than the database pool has connections, requests holding a connection can
    # wait forever for a free thread (and Render restarts the hung server). So the server's worker
    # threads (db_worker_threads) are always kept below db_pool_size + db_max_overflow.
    db_pool_size: int = 10
    db_max_overflow: int = 30
    db_pool_timeout: float = 15.0
    db_worker_threads: int = 30
    auto_create_tables: bool = False  # tests / quick local runs only; production uses Alembic

    # --- Storage -----------------------------------------------------------
    # "local" stores files on disk under storage_dir. "database" stores blobs in a
    # dedicated table (use this on hosts with an ephemeral disk such as Render free).
    storage_backend: str = "local"
    storage_dir: str = "./data/storage"

    # --- Sessions / cookies -----------------------------------------------
    session_cookie_name: str = "hive_session"
    csrf_cookie_name: str = "hive_csrf"
    session_days: int = 14
    cookie_secure: bool = False  # set true in production (HTTPS)

    # --- Email -------------------------------------------------------------
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = "Hive Code <no-reply@example.com>"
    email_verification_required: bool = True

    # --- Google OAuth -----------------------------------------------------
    google_client_id: str = ""
    google_client_secret: str = ""

    # --- GitHub OAuth (optional: import repos, push/pull) -------------------
    github_client_id: str = ""
    github_client_secret: str = ""
    # Tests only: allow file:/// remotes so push/pull can be tested without GitHub.
    git_allow_local_remotes: bool = False

    # --- Hosting of user sites (optional) ----------------------------------
    # Deployed static sites are always reachable at {backend}/sites/{slug}/.
    # Set DEPLOY_BASE_DOMAIN (e.g. sites.example.com, with a wildcard DNS record pointing
    # at this backend) to also serve them at https://{slug}.{DEPLOY_BASE_DOMAIN}.
    deploy_base_domain: str = ""
    # The DNS target users point their custom domains at (CNAME). Required for custom domains.
    custom_domain_target: str = ""
    max_deploy_mb: int = 25

    # --- Admin bootstrap ---------------------------------------------------
    # Comma-separated emails that become administrators when they verify / sign in.
    # This is the ONLY way to become admin besides an existing admin promoting you.
    admin_emails: str = ""

    # --- AI providers (platform-managed credentials) ----------------------
    gemini_api_key: str = ""
    gemini_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai"
    gemini_model: str = "gemini-flash-latest"
    gemini_fast_model: str = "gemini-flash-lite-latest"

    openrouter_api_key: str = ""
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    openrouter_model: str = "openrouter/free"
    openrouter_fast_model: str = "openrouter/free"

    groq_api_key: str = ""
    groq_base_url: str = "https://api.groq.com/openai/v1"
    # Groq retired the Llama 3.x models on 2026-08-16; these are its recommended replacements.
    groq_model: str = "openai/gpt-oss-120b"
    groq_fast_model: str = "openai/gpt-oss-20b"

    # More OpenAI-compatible providers (see app/providers/catalog.py for links and free tiers).
    mistral_api_key: str = ""
    mistral_model: str = ""  # empty = catalog default
    mistral_fast_model: str = ""
    cohere_api_key: str = ""
    cohere_model: str = ""
    cohere_fast_model: str = ""
    huggingface_api_key: str = ""
    huggingface_model: str = ""
    huggingface_fast_model: str = ""
    cloudflare_api_key: str = ""  # an API token with the Workers AI permission
    cloudflare_account_id: str = ""
    cloudflare_model: str = ""
    cloudflare_fast_model: str = ""

    ollama_base_url: str = ""  # e.g. http://localhost:11434/v1 ; empty = disabled
    ollama_model: str = "qwen2.5-coder:7b"
    ollama_fast_model: str = "qwen2.5-coder:1.5b"

    provider_order: str = "gemini,openrouter,groq,mistral,cohere,huggingface,cloudflare,ollama"
    ai_timeout_seconds: float = 60.0
    # A streamed answer must start within this many seconds, or the next provider is tried.
    # Keeps the whole fallback chain well inside proxy limits (Netlify edge: 40 s to first byte).
    ai_first_token_seconds: float = 20.0
    ai_max_retries: int = 1

    # --- Execution ---------------------------------------------------------
    execution_runner_url: str = ""  # e.g. http://runner:9000 ; empty = server execution disabled
    execution_runner_token: str = ""
    execution_timeout_seconds: int = 20

    # --- Rate limiting -----------------------------------------------------
    auth_rate_limit_per_minute: int = 20
    login_failures_before_lock: int = 5
    login_lock_minutes: int = 15

    @field_validator("database_url")
    @classmethod
    def _psycopg_driver(cls, v: str) -> str:
        # Hosts like Neon and Render hand out postgres:// or postgresql:// URLs; use the psycopg 3 driver.
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+psycopg://" + v[len(prefix):]
        return v

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def admin_email_set(self) -> set[str]:
        return {e.strip().lower() for e in self.admin_emails.split(",") if e.strip()}

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def google_enabled(self) -> bool:
        return bool(self.google_client_id and self.google_client_secret)

    @property
    def github_enabled(self) -> bool:
        return bool(self.github_client_id and self.github_client_secret)

    @property
    def email_enabled(self) -> bool:
        return bool(self.smtp_host)


@lru_cache
def get_settings() -> Settings:
    return Settings()
